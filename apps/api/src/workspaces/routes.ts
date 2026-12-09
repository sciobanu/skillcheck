import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { email, name, password, token } from "../auth/routes.js";
import type { AuthDeps } from "../auth/service.js";
import { HttpError } from "../http/errors.js";
import { issueSession, requireMember, requireUser, setCurrentWorkspace } from "../http/session.js";
import {
  acceptInvite,
  inviteMember,
  isMemberOf,
  listMembers,
  removeMember,
  transferOwnership,
} from "./service.js";

export function registerWorkspaceRoutes(app: FastifyInstance): void {
  const deps = (): AuthDeps => ({
    db: app.db,
    mailer: app.mailer,
    appUrl: app.config.appUrl,
    now: app.now,
  });
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };

  r.get("/api/members", member, async (req) => listMembers(deps(), req.workspaceId!));

  r.post("/api/members/invite", { ...member, schema: { body: z.object({ email }) } }, async (req, reply) => {
    await inviteMember(deps(), req.user!, req.workspaceId!, req.body.email);
    return reply.code(202).send({ ok: true });
  });

  r.post(
    "/api/members/accept",
    { schema: { body: z.object({ token, name: name.optional(), password: password.optional() }) } },
    async (req, reply) => {
      const { userId, workspaceId, created } = await acceptInvite(deps(), req.user?.id ?? null, req.body);
      if (created) await issueSession(reply, userId, workspaceId);
      else await setCurrentWorkspace(req, workspaceId);
      return reply.code(200).send({ workspaceId });
    },
  );

  r.delete(
    "/api/members/:userId",
    { ...member, schema: { params: z.object({ userId: z.uuid() }) } },
    async (req, reply) => {
      await removeMember(deps(), req.user!, req.workspaceId!, req.params.userId);
      return reply.code(204).send();
    },
  );

  r.post(
    "/api/workspaces/current",
    { preHandler: requireUser, schema: { body: z.object({ workspaceId: z.uuid() }) } },
    async (req, reply) => {
      if (!(await isMemberOf(deps(), req.user!.id, req.body.workspaceId))) {
        throw new HttpError(403, "You are not a member of this workspace.");
      }
      await setCurrentWorkspace(req, req.body.workspaceId);
      return reply.code(200).send({ ok: true });
    },
  );

  r.post(
    "/api/workspaces/owner",
    { ...member, schema: { body: z.object({ userId: z.uuid() }) } },
    async (req, reply) => {
      await transferOwnership(deps(), req.user!, req.workspaceId!, req.body.userId);
      return reply.code(200).send({ ok: true });
    },
  );
}
