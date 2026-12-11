import type { FastifyInstance, FastifyRequest } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { email, name, password, token } from "../auth/routes.js";
import { linkSecrets } from "../candidates/links.js";
import { confirmPassword, sendVerificationEmail, type AuthDeps } from "../auth/service.js";
import { HttpError } from "../http/errors.js";
import { errorReport } from "../http/logging.js";
import {
  isWorkspaceActive,
  issueSession,
  requireAdmin,
  requireMember,
  requireUser,
  setCurrentWorkspace,
  WORKSPACE_BLOCKED,
} from "../http/session.js";
import {
  acceptInvite,
  cancelInvitation,
  changeRole,
  deleteWorkspace,
  eraseForBlockedOwner,
  invitationLink,
  inviteMember,
  isMemberOf,
  joinPreview,
  listInvitations,
  listMembers,
  removeMember,
  resendMemberConfirmation,
  resendInvitation,
  transferOwnership,
  type InviteDeps,
} from "./service.js";
import { recordEvent } from "../platform/events.js";
import { acceptDpa } from "./dpa.js";
import { findLogo, getSettings, removeLogo, setLogo, setNotifications, updateSettings } from "./settings.js";
import { getTwoFactorPolicy, setTwoFactorRequirement } from "./two-factor.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function registerWorkspaceRoutes(app: FastifyInstance): void {
  const deps = (): AuthDeps => ({
    db: app.db,
    mailer: app.mailer,
    appUrl: app.config.appUrl,
    now: app.now,
  });
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };
  const admin = { preHandler: requireAdmin };

  // Invitations send mail to arbitrary addresses: limit per signed-in user (IP as fallback).
  // createRateLimit rather than rateLimit, which runs at most once per request. Built on first use
  // because the rate-limit plugin is not loaded yet while routes are registered.
  let inviteLimit: ReturnType<typeof app.createRateLimit> | undefined;
  const limitInvites = async (req: FastifyRequest) => {
    inviteLimit ??= app.createRateLimit({
      max: app.config.inviteRateLimitPerHour,
      timeWindow: "1 hour",
      keyGenerator: (r) => r.user?.id ?? r.ip,
    });
    const result = await inviteLimit(req);
    if (!result.isAllowed && result.isExceeded) throw new HttpError(429, "Too many invitations, try again later");
  };

  // Whether each member has 2FA on is for owners and admins only.
  r.get("/api/members", member, async (req) => {
    const list = await listMembers(deps(), req.workspaceId!);
    return req.role === "member" ? list.map(({ twoFactor: _, ...m }) => m) : list;
  });

  const inviteDeps = (req: FastifyRequest): InviteDeps => ({ ...deps(), secrets: linkSecrets(app.config), log: req.log });
  const invitationParams = z.object({ id: z.string() });

  // A new invitation is 201; inviting an address with an open invitation updates and resends it (200).
  r.post(
    "/api/members/invite",
    {
      preHandler: [requireMember, limitInvites],
      schema: { body: z.object({ email, role: z.enum(["admin", "member"]).default("member") }) },
    },
    async (req, reply) => {
      const { created, ...out } = await inviteMember(inviteDeps(req), req.user!, req.workspaceId!, req.body.email, req.body.role);
      // The role only: the invited address stays out of the platform log.
      await recordEvent(app.db, req.log, {
        kind: "member.invited",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
        detail: req.body.role,
      });
      return reply.code(created ? 201 : 200).send(out);
    },
  );

  r.get("/api/members/invitations", member, async (req) => listInvitations(inviteDeps(req), req.workspaceId!));

  r.get("/api/members/invitations/:id/link", { ...member, schema: { params: invitationParams } }, async (req) =>
    invitationLink(inviteDeps(req), req.user!, req.workspaceId!, req.params.id),
  );

  r.post(
    "/api/members/invitations/:id/resend",
    { preHandler: [requireMember, limitInvites], schema: { params: invitationParams } },
    async (req) => resendInvitation(inviteDeps(req), req.user!, req.workspaceId!, req.params.id),
  );

  r.delete("/api/members/invitations/:id", { ...member, schema: { params: invitationParams } }, async (req, reply) => {
    await cancelInvitation(inviteDeps(req), req.user!, req.workspaceId!, req.params.id);
    return reply.code(204).send();
  });

  // Public: the join page shows who invited whom before the person signs up or in.
  r.get("/api/members/join-preview", { schema: { querystring: z.object({ token }) } }, async (req) =>
    joinPreview(inviteDeps(req), req.query.token),
  );

  r.post(
    "/api/members/accept",
    { schema: { body: z.object({ token, name: name.optional(), password: password.optional() }) } },
    async (req, reply) => {
      const d = inviteDeps(req);
      const { userId, workspaceId, created, email } = await acceptInvite(d, req.user?.id ?? null, req.body);
      await recordEvent(app.db, req.log, { kind: "member.joined", at: app.now(), userId, workspaceId });
      if (created) {
        await issueSession(reply, userId, workspaceId);
        // The account starts unverified and gets the sign-up verification email; a failed mail must not fail the join.
        try {
          if ((await sendVerificationEmail(d, userId, email)) === "ceiling") {
            req.log.error("daily ceiling for sign-in emails reached");
          }
        } catch (err) {
          req.log.error(errorReport(err), "failed to send verification email");
        }
      } else await setCurrentWorkspace(req, workspaceId);
      return reply.code(200).send({ workspaceId });
    },
  );

  r.delete(
    "/api/members/:userId",
    { ...member, schema: { params: z.object({ userId: z.uuid() }) } },
    async (req, reply) => {
      await removeMember(deps(), req.user!, req.workspaceId!, req.params.userId);
      await recordEvent(app.db, req.log, {
        // The same route serves leaving: then the caller is the one who went.
        kind: req.params.userId === req.user!.id ? "member.left" : "member.removed",
        at: app.now(),
        userId: req.user!.id,
        workspaceId: req.workspaceId!,
      });
      return reply.code(204).send();
    },
  );

  r.post(
    "/api/members/:userId/resend-invitation",
    { ...admin, schema: { params: z.object({ userId: z.uuid() }) } },
    async (req, reply) => {
      await resendMemberConfirmation(deps(), req.workspaceId!, req.user!.name, req.params.userId);
      return reply.code(202).send({ ok: true });
    },
  );

  r.patch(
    "/api/members/:userId",
    {
      ...admin,
      schema: { params: z.object({ userId: z.uuid() }), body: z.object({ role: z.enum(["admin", "member"]) }) },
    },
    async (req, reply) => {
      await changeRole(deps(), req.user!.id, req.workspaceId!, req.params.userId, req.body.role);
      return reply.code(204).send();
    },
  );

  r.post(
    "/api/workspaces/current",
    { preHandler: requireUser, schema: { body: z.object({ workspaceId: z.uuid() }) } },
    async (req, reply) => {
      if (!(await isMemberOf(deps(), req.user!.id, req.body.workspaceId))) {
        throw new HttpError(403, "You are not a member of this organization.");
      }
      if (!(await isWorkspaceActive(app.db, req.body.workspaceId))) throw new HttpError(403, WORKSPACE_BLOCKED);
      await setCurrentWorkspace(req, req.body.workspaceId);
      return reply.code(200).send({ ok: true });
    },
  );

  r.delete(
    "/api/workspaces/current",
    { ...member, schema: { body: z.object({ confirmName: z.string().max(200), password: z.string().min(1).max(200) }) } },
    async (req, reply) => {
      await confirmPassword(deps(), req.user!.id, req.body.password);
      await deleteWorkspace(app.db, req.user!, req.workspaceId!, req.body.confirmName, app.now());
      return reply.code(204).send();
    },
  );

  // Only for the owner of a blocked company: active ones use POST /api/candidates/erase.
  r.post(
    "/api/workspaces/:id/erase-candidate",
    { preHandler: requireUser, schema: { params: z.object({ id: z.string() }), body: z.object({ email }) } },
    async (req) => {
      if (!UUID.test(req.params.id)) throw new HttpError(404, "Not found");
      await eraseForBlockedOwner(app.db, req.user!.id, req.params.id, req.body.email);
      return { ok: true };
    },
  );

  r.post("/api/workspaces/dpa", member, async (req) => {
    await acceptDpa(app.db, req.workspaceId!, req.user!.id, app.now());
    return { ok: true };
  });

  r.get("/api/settings", member, async (req) => getSettings(app.db, req.workspaceId!, req.user!.id));

  r.patch(
    "/api/settings",
    {
      ...admin,
      schema: {
        body: z.object({
          name: name.optional(),
          brandColor: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
          privacyNotice: z.string().trim().max(3000).optional(),
          retentionMonths: z.number().int().min(1).max(24).optional(),
        }),
      },
    },
    async (req) => updateSettings(app.db, req.workspaceId!, req.user!.id, req.body),
  );

  r.get("/api/settings/two-factor", admin, async (req) => getTwoFactorPolicy(app.db, req.workspaceId!));

  r.put(
    "/api/settings/two-factor",
    { ...admin, schema: { body: z.object({ required: z.boolean(), code: z.string().max(20) }) } },
    async (req) => setTwoFactorRequirement(app, req, req.body.required, req.body.code),
  );

  r.put(
    "/api/settings/notifications",
    { ...member, schema: { body: z.object({ submissions: z.boolean() }) } },
    async (req) => setNotifications(app.db, req.workspaceId!, req.user!.id, req.body.submissions),
  );

  // A 200 KB logo is about 270 KB as a data URL, well inside Fastify's default 1 MB body limit.
  r.put(
    "/api/settings/logo",
    {
      ...admin,
      schema: {
        body: z.object({
          dataUrl: z.string(),
          width: z.number().int().min(1).max(4096),
          height: z.number().int().min(1).max(4096),
        }),
      },
    },
    async (req) => setLogo(app.db, req.workspaceId!, req.user!.id, req.body),
  );

  r.delete("/api/settings/logo", admin, async (req) => removeLogo(app.db, req.workspaceId!, req.user!.id));

  // Public (emails and the candidate page show it); the hash in the path makes it safe to cache for good.
  r.get(
    "/api/logos/:workspaceId/:hash",
    { schema: { params: z.object({ workspaceId: z.string(), hash: z.string() }) } },
    async (req, reply) => {
      const { workspaceId, hash } = req.params;
      const logo = UUID.test(workspaceId) && /^[0-9a-f]{16}$/.test(hash) ? await findLogo(app.db, workspaceId, hash) : null;
      if (!logo) throw new HttpError(404, "Not found");
      return reply
        .header("Content-Type", logo.type)
        .header("Cache-Control", "public, max-age=31536000, immutable")
        .header("X-Content-Type-Options", "nosniff")
        .send(Buffer.from(logo.data, "base64"));
    },
  );

  r.post(
    "/api/workspaces/owner",
    { ...member, schema: { body: z.object({ userId: z.uuid(), password: z.string().min(1).max(200) }) } },
    async (req, reply) => {
      await confirmPassword(deps(), req.user!.id, req.body.password);
      await transferOwnership(deps(), req.user!, req.workspaceId!, req.body.userId);
      return reply.code(200).send({ ok: true });
    },
  );
}
