import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { withWorkspace, type Tx } from "../db/client.js";
import { requireMember } from "../http/session.js";
import { createCandidate, deleteCandidate, listCandidates, MAX_EMAIL, MAX_NAME, updateCandidate } from "./service.js";

const nameField = z.string().trim().min(1).max(MAX_NAME);
const emailField = z.string().trim().max(MAX_EMAIL).pipe(z.email());
const extraTime = z.union([z.literal(0), z.literal(25), z.literal(50), z.literal(100)]);
// Any string: a malformed id is answered 404 by the service, like a missing candidate.
const params = z.object({ candidateId: z.string() });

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
}
