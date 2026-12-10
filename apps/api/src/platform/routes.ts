import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { withPlatform } from "../db/client.js";
import { requirePlatformAdmin } from "../http/session.js";
import { funnel } from "./funnel.js";
import { getCompany, listCompanies, resetUsage, setBlocked } from "./service.js";

// Any string: a malformed id is answered 404 by the service, like a missing company.
const params = z.object({ workspaceId: z.string() });

/** The Vettora operator's dashboard: the funnel, and every company with its usage this month. */
export function registerPlatformRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const platform = { preHandler: requirePlatformAdmin };

  r.get("/api/platform/companies", platform, async () => withPlatform(app.db, (tx) => listCompanies(tx, app.now())));

  r.get("/api/platform/funnel", platform, async () => withPlatform(app.db, (tx) => funnel(tx, app.now())));

  r.post("/api/platform/companies/:workspaceId/reset", { ...platform, schema: { params } }, async (req) => {
    const now = app.now();
    const { workspaceId } = req.params;
    return withPlatform(app.db, async (tx) => {
      const before = await getCompany(tx, workspaceId, now);
      const after = await resetUsage(tx, workspaceId, now);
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
      return after;
    });
  });

  for (const [action, blocked] of [["block", true], ["unblock", false]] as const) {
    r.post(`/api/platform/companies/:workspaceId/${action}`, { ...platform, schema: { params } }, async (req) => {
      const { workspaceId } = req.params;
      const company = await withPlatform(app.db, (tx) => setBlocked(tx, workspaceId, blocked, app.now()));
      req.log.info({ platformAdminId: req.user!.id, workspaceId }, `platform admin ${action}ed a company`);
      return company;
    });
  }
}
