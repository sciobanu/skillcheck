import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { email } from "../auth/routes.js";
import { getDashboard } from "../dashboard/service.js";
import { withWorkspace } from "../db/client.js";
import { HttpError } from "../http/errors.js";
import { requireMember } from "../http/session.js";
import { recordEvent } from "../platform/events.js";
import { findReferrer, referralOverview, REFERRAL_CODE, sendReferralInvite } from "./service.js";

export function registerReferralRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const member = { preHandler: requireMember };

  r.get("/api/dashboard", member, async (req) =>
    withWorkspace(app.db, req.workspaceId!, (tx) => getDashboard(tx, req.workspaceId!, app.now())),
  );

  r.get("/api/referrals", member, async (req) =>
    withWorkspace(app.db, req.workspaceId!, (tx) => referralOverview(tx, req.workspaceId!, app.now())),
  );

  r.post("/api/referrals", { ...member, schema: { body: z.object({ email }) } }, async (req, reply) => {
    await sendReferralInvite(
      { db: app.db, mailer: app.mailer, appUrl: app.config.appUrl, now: app.now, log: req.log },
      { workspaceId: req.workspaceId!, userId: req.user!.id, email: req.body.email },
    );
    // Never the address: the platform log holds no personal data.
    await recordEvent(app.db, req.log, { kind: "referral.invited", at: app.now(), userId: req.user!.id, workspaceId: req.workspaceId! });
    return reply.code(201).send({ sent: true });
  });

  /** Public: names the company behind a referral link on the sign-up page. */
  r.get(
    "/api/referrals/code/:code",
    { schema: { params: z.object({ code: z.string().regex(REFERRAL_CODE) }) } },
    async (req) => {
      const referrer = await findReferrer(app.db, req.params.code);
      if (!referrer) throw new HttpError(404, "This referral link isn't valid.");
      return { companyName: referrer.name };
    },
  );
}
