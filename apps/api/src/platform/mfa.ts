import { and, eq, isNull, lt, or } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { assertNotLocked, clearFailedSignins, recordFailedSignin } from "../auth/service.js";
import { decryptSecret, encryptSecret, newSecret, otpauthUri, verifyTotp } from "../auth/totp.js";
import { users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { markSessionMfa, requireOperator } from "../http/session.js";

const WRONG_CODE = "That code didn't match. Enter the newest code from your authenticator app.";

/**
 * The operator's authenticator: setup stores a new secret (encrypted) until the first right code turns it on; after
 * that a code opens the platform for this session. Resetting a lost authenticator is done in the database
 * (clear totp_secret and totp_enabled_at), never from the app, so a stolen session can't replace it.
 */
export function registerPlatformMfaRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const operator = { preHandler: requireOperator };

  r.post("/api/platform/mfa/setup", operator, async (req) => {
    const [user] = await app.db.select().from(users).where(eq(users.id, req.user!.id));
    if (!user || user.totpEnabledAt) throw new HttpError(409, "The authenticator is already set up.");
    const secret = newSecret();
    await app.db
      .update(users)
      .set({ totpSecret: encryptSecret(secret, app.config.sessionSecret), totpLastStep: null })
      .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)));
    return { secret, uri: otpauthUri(secret, user.email) };
  });

  r.post(
    "/api/platform/mfa/verify",
    { ...operator, schema: { body: z.object({ code: z.string().max(20) }) } },
    async (req) => {
      const now = app.now();
      const [user] = await app.db.select().from(users).where(eq(users.id, req.user!.id));
      if (!user?.totpSecret) throw new HttpError(400, "Set up the authenticator first.");
      assertNotLocked(user, now);
      const step = verifyTotp(decryptSecret(user.totpSecret, app.config.sessionSecret), req.body.code, now, user.totpLastStep);
      // Only the request that moves the last step forward wins, so two sessions can't spend the same code.
      const accepted =
        step !== null &&
        (
          await app.db
            .update(users)
            .set({ totpLastStep: step, totpEnabledAt: user.totpEnabledAt ?? new Date(now) })
            .where(and(eq(users.id, user.id), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
            .returning({ id: users.id })
        ).length === 1;
      if (!accepted) {
        await recordFailedSignin(app.db, user.id, now);
        throw new HttpError(400, WRONG_CODE);
      }
      await clearFailedSignins(app.db, user);
      await markSessionMfa(req);
      if (!user.totpEnabledAt) req.log.info({ platformAdminId: user.id }, "platform admin set up an authenticator");
      return { ok: true };
    },
  );
}
