import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { email } from "../auth/routes.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { requireMember } from "../http/session.js";
import { recordEvent } from "../platform/events.js";
import { allowRetake, cancel, changeStart, copyLink, invite, resend, startNow } from "./invitations.js";
import {
  createCandidate,
  deleteCandidate,
  eraseCandidate,
  listCandidates,
  MAX_EMAIL,
  MAX_NAME,
  updateCandidate,
} from "./service.js";

// No control characters: names reach email subjects, where CR/LF could add headers.
const nameField = z
  .string()
  .trim()
  .min(1)
  .max(MAX_NAME)
  .refine((v) => !/\p{Cc}/u.test(v), "must not contain control characters");
const emailField = z.string().trim().max(MAX_EMAIL).pipe(z.email());
const extraTime = z.union([z.literal(0), z.literal(25), z.literal(50), z.literal(100)]);
// Any string: a malformed id is answered 404 by the service, like a missing candidate.
const params = z.object({ candidateId: z.string() });
const invitationParams = z.object({ invitationId: z.string() });
const startChoice = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("now") }),
  z.object({ mode: z.literal("at"), at: z.number().int() }),
  z.object({ mode: z.literal("manual") }),
]);
// A calendar invite goes only with a set start; asked for with any other start, it is refused.
const inviteStart = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("now") }).strict(),
  z.object({ mode: z.literal("at"), at: z.number().int(), calendarInvite: z.boolean().optional() }),
  z.object({ mode: z.literal("manual") }).strict(),
]);
const inviteBody = z.object({
  projectId: z.string(),
  start: inviteStart.optional(),
  expiresAt: z.number().int().optional(),
  coordinatorId: z.string().nullable().optional(),
});

export function registerCandidateRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };
  const inWorkspace = <T>(workspaceId: string | null | undefined, fn: (tx: Tx) => Promise<T>) =>
    withWorkspace(app.db, workspaceId!, fn);

  r.get("/api/candidates", member, async (req) =>
    inWorkspace(req.workspaceId, (tx) => listCandidates(tx, app.now())),
  );

  r.post(
    "/api/candidates",
    {
      ...member,
      schema: { body: z.object({ name: nameField, email: emailField, extraTime: extraTime.default(0) }) },
    },
    async (req, reply) => {
      const candidate = await inWorkspace(req.workspaceId, (tx) =>
        createCandidate(tx, req.workspaceId!, app.now(), req.body),
      );
      // No name or email: the platform log counts candidates, it doesn't name them.
      await recordEvent(app.db, req.log, {
        kind: "candidate.added",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
      });
      return reply.code(201).send(candidate);
    },
  );

  r.patch(
    "/api/candidates/:candidateId",
    {
      ...member,
      schema: {
        params,
        body: z.object({ name: nameField.optional(), email: emailField.optional(), extraTime: extraTime.optional() }),
      },
    },
    async (req) =>
      inWorkspace(req.workspaceId, (tx) => updateCandidate(tx, req.params.candidateId, app.now(), req.body)),
  );

  r.delete("/api/candidates/:candidateId", { ...member, schema: { params } }, async (req, reply) => {
    await inWorkspace(req.workspaceId, (tx) => deleteCandidate(tx, req.params.candidateId));
    return reply.code(204).send();
  });

  // The same answer whether or not the address belonged to a candidate.
  r.post("/api/candidates/erase", { ...member, schema: { body: z.object({ email }) } }, async (req) => {
    await inWorkspace(req.workspaceId, (tx) => eraseCandidate(tx, req.workspaceId!, req.body.email));
    return { ok: true };
  });

  r.post(
    "/api/candidates/:candidateId/invitations",
    { ...member, schema: { params, body: inviteBody } },
    async (req, reply) => {
      const { projectId, ...options } = req.body;
      const view = await invite(app, req.user!.id, req.workspaceId!, req.params.candidateId, projectId, options);
      await recordEvent(app.db, req.log, {
        kind: "candidate.invited",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        projectId: req.body.projectId,
      });
      return reply.code(201).send(view);
    },
  );

  r.post("/api/invitations/:invitationId/resend", { ...member, schema: { params: invitationParams } }, async (req) =>
    resend(app, req.user!.id, req.workspaceId!, req.params.invitationId),
  );

  // Any member, admin or owner can open a waiting invitation, or change when it opens.
  r.post("/api/invitations/:invitationId/start", { ...member, schema: { params: invitationParams } }, async (req) =>
    startNow(app, req.workspaceId!, req.params.invitationId),
  );

  r.put(
    "/api/invitations/:invitationId/start",
    { ...member, schema: { params: invitationParams, body: startChoice } },
    async (req) => changeStart(app, req.workspaceId!, req.params.invitationId, req.body),
  );

  r.post("/api/invitations/:invitationId/retake", { ...member, schema: { params: invitationParams } }, async (req) =>
    allowRetake(app, req.workspaceId!, req.params.invitationId),
  );

  r.get("/api/invitations/:invitationId/link", { ...member, schema: { params: invitationParams } }, async (req) =>
    copyLink(app, req.workspaceId!, req.params.invitationId),
  );

  r.delete("/api/invitations/:invitationId", { ...member, schema: { params: invitationParams } }, async (req, reply) => {
    await cancel(app, req.workspaceId!, req.params.invitationId);
    return reply.code(204).send();
  });
}
