import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { withPlatform } from "../db/client.js";
import { requirePlatformAdmin } from "../http/session.js";
import { funnel } from "./funnel.js";
import { EVENT_TYPES, lastWeek, listActivity, recordEvent } from "./events.js";
import { getCompany, listCompanies, resetUsage, setBlocked } from "./service.js";
import { email, name, token } from "../auth/routes.js";
import {
  cancelCompanyInvitation,
  inviteCompany,
  listCompanyInvitations,
  previewCompanyInvite,
  resendCompanyInvitation,
  type CompanyInviteDeps,
} from "./company-invites.js";

// Any string: a malformed id is answered 404 by the service, like a missing company.
const params = z.object({ workspaceId: z.string() });
const invitationParams = z.object({ id: z.uuid() });
const companyInviteBody = z.object({
  email,
  // First name only, for the greeting; may be left empty.
  contactName: z.union([name.pipe(z.string().max(60)), z.literal("")]).default(""),
  companyName: name,
});

const activityQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  type: z.enum(EVENT_TYPES).optional(),
  q: z.string().max(200).optional(),
});

/** The Vettora operator's dashboard: last week's numbers, the activity log, and every company with its usage. */
export function registerPlatformRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const platform = { preHandler: requirePlatformAdmin };

  r.get("/api/platform/companies", platform, async () => withPlatform(app.db, (tx) => listCompanies(tx, app.now())));

  const inviteDeps = (log: CompanyInviteDeps["log"]): CompanyInviteDeps => ({
    db: app.db,
    mailer: app.mailer,
    appUrl: app.config.appUrl,
    sessionSecret: app.config.sessionSecret,
    now: app.now,
    log,
  });

  r.get("/api/platform/company-invitations", platform, async () =>
    withPlatform(app.db, (tx) => listCompanyInvitations(tx, app.now())),
  );

  r.post("/api/platform/company-invitations", { ...platform, schema: { body: companyInviteBody } }, async (req, reply) => {
    const result = await inviteCompany(inviteDeps(req.log), req.user!.id, req.body);
    await recordEvent(app.db, req.log, {
      kind: "platform.company_invited",
      at: app.now(),
      userId: req.user!.id,
      detail: req.body.companyName,
    });
    return reply.code(result.created ? 201 : 200).send(result);
  });

  r.post("/api/platform/company-invitations/:id/resend", { ...platform, schema: { params: invitationParams } }, async (req) =>
    resendCompanyInvitation(inviteDeps(req.log), req.params.id),
  );

  r.delete("/api/platform/company-invitations/:id", { ...platform, schema: { params: invitationParams } }, async (req, reply) => {
    await withPlatform(app.db, (tx) => cancelCompanyInvitation(tx, req.params.id, app.now()));
    return reply.code(204).send();
  });

  // Public: the sign-up form fills in the invited address and company from the link.
  r.get("/api/company-invite/preview", { schema: { querystring: z.object({ token }) } }, async (req) =>
    previewCompanyInvite({ db: app.db, sessionSecret: app.config.sessionSecret, now: app.now }, req.query.token),
  );

  // No longer shown on the page (the activity log replaced it); kept for the spec's funnel numbers (5.9).
  r.get("/api/platform/funnel", platform, async () => withPlatform(app.db, (tx) => funnel(tx, app.now())));

  r.get("/api/platform/last-week", platform, async () => withPlatform(app.db, (tx) => lastWeek(tx, app.now())));

  r.get("/api/platform/activity", { ...platform, schema: { querystring: activityQuery } }, async (req) =>
    withPlatform(app.db, (tx) => listActivity(tx, req.query)),
  );

  r.post("/api/platform/companies/:workspaceId/reset", { ...platform, schema: { params } }, async (req) => {
    const now = app.now();
    const { workspaceId } = req.params;
    const after = await withPlatform(app.db, async (tx) => {
      const before = await getCompany(tx, workspaceId, now);
      const company = await resetUsage(tx, workspaceId, now);
      req.log.info(
        {
          platformAdminId: req.user!.id,
          workspaceId,
          month: before.month,
          startedBefore: before.started,
          invitesSentBefore: before.invitesSent,
        },
        "platform admin reset a company's usage",
      );
      return company;
    });
    await recordEvent(app.db, req.log, { kind: "platform.usage_reset", at: now, userId: req.user!.id, workspaceId });
    return after;
  });

  for (const [action, blocked] of [["block", true], ["unblock", false]] as const) {
    r.post(`/api/platform/companies/:workspaceId/${action}`, { ...platform, schema: { params } }, async (req) => {
      const { workspaceId } = req.params;
      const now = app.now();
      const company = await withPlatform(app.db, (tx) => setBlocked(tx, workspaceId, blocked, now));
      req.log.info({ platformAdminId: req.user!.id, workspaceId }, `platform admin ${action}ed a company`);
      await recordEvent(app.db, req.log, {
        kind: blocked ? "platform.blocked" : "platform.unblocked",
        at: now,
        userId: req.user!.id,
        workspaceId,
      });
      return company;
    });
  }
}
