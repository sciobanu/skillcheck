import { createHash, randomInt } from "node:crypto";
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { Db, Tx } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { markSessionMfa, organizationsRequiring, requireUser } from "../http/session.js";
import { recordEvent } from "../platform/events.js";
import { assertNotLocked, clearFailedSignins, recordFailedSignin } from "./service.js";
import { decryptSecret, encryptSecret, newSecret, otpauthUri, verifyTotp } from "./totp.js";

/**
 * Two-step verification (2FA) for every user: an authenticator app plus backup codes. The secret is the same one the
 * platform uses (users.totp_*), so an operator's code at sign-in also opens the platform.
 */

export const WRONG_CODE = "That code didn't match. Enter the newest code from your authenticator app, or a backup code.";
export const OWN_2FA_FIRST = "Turn on your own two-step verification (2FA) first, so you can't lock yourself out.";

const BACKUP_COUNT = 10;
// No 0/o, 1/l/i: the codes are typed from paper.
const BACKUP_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const BACKUP_CODE = /^[a-z0-9]{4}-?[a-z0-9]{4}$/;

const normalizeBackup = (typed: string) => typed.trim().toLowerCase().replace(/\s+/g, "");
const hashBackup = (code: string) => createHash("sha256").update(code.replace("-", "")).digest("hex");

/** Ten new codes ("4fk2-9wqd"), shown once; only their hashes are stored. */
export function newBackupCodes(): { codes: string[]; hashes: string[] } {
  const codes = Array.from({ length: BACKUP_COUNT }, () => {
    const s = Array.from({ length: 8 }, () => BACKUP_ALPHABET[randomInt(BACKUP_ALPHABET.length)]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
  return { codes, hashes: codes.map(hashBackup) };
}

/**
 * Checks a code the signed-in user typed: a 6-digit app code, or (when `backup`) one of their backup codes, which is
 * then used up. `enabling`: the first code, which turns 2FA on. Wrong codes count toward the sign-in wait, like wrong
 * passwords.
 */
export async function checkCode(
  app: FastifyInstance,
  userId: string,
  typed: string,
  opts: { backup: boolean; enabling?: boolean },
): Promise<"app" | "backup"> {
  const now = app.now();
  const [user] = await app.db.select().from(users).where(eq(users.id, userId));
  if (!user?.totpSecret || (!opts.enabling && !user.totpEnabledAt)) throw new HttpError(400, "Two-step verification is off.");
  assertNotLocked(user, now);
  let used: "app" | "backup" | null = null;
  const step = verifyTotp(decryptSecret(user.totpSecret, app.config), typed, now, user.totpLastStep);
  if (step !== null) {
    // Only the request that moves the last step forward wins, so two sessions can't spend the same code.
    const won = await app.db
      .update(users)
      .set({ totpLastStep: step, totpEnabledAt: user.totpEnabledAt ?? new Date(now) })
      .where(and(eq(users.id, userId), or(isNull(users.totpLastStep), lt(users.totpLastStep, step))))
      .returning({ id: users.id });
    if (won.length === 1) used = "app";
  } else if (opts.backup && user.totpEnabledAt && BACKUP_CODE.test(normalizeBackup(typed))) {
    const hash = hashBackup(normalizeBackup(typed));
    const won = await app.db
      .update(users)
      .set({ totpBackupCodes: sql`${users.totpBackupCodes} - ${hash}::text` })
      .where(and(eq(users.id, userId), sql`jsonb_exists(${users.totpBackupCodes}, ${hash}::text)`))
      .returning({ id: users.id });
    if (won.length === 1) used = "backup";
  }
  if (!used) {
    await recordFailedSignin(app.db, userId, now);
    throw new HttpError(400, WRONG_CODE);
  }
  await clearFailedSignins(app.db, user);
  return used;
}

/** Turns the user's 2FA off: the secret, its last step and the backup codes go. */
export async function clearTwoFactor(db: Db | Tx, userId: string): Promise<void> {
  await db
    .update(users)
    .set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null, totpBackupCodes: null })
    .where(eq(users.id, userId));
}

const codeBody = { schema: { body: z.object({ code: z.string().max(20) }) } };

export function registerTwoFactorRoutes(app: FastifyInstance): void {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const signedIn = { preHandler: requireUser };

  /** Step 1: a new secret for the app (replacing an unfinished setup). */
  r.post("/api/me/2fa/setup", signedIn, async (req) => {
    const [user] = await app.db.select().from(users).where(eq(users.id, req.user!.id));
    if (!user || user.totpEnabledAt) throw new HttpError(409, "Two-step verification is already on.");
    const secret = newSecret();
    await app.db
      .update(users)
      .set({ totpSecret: encryptSecret(secret, app.config), totpLastStep: null })
      .where(and(eq(users.id, user.id), isNull(users.totpEnabledAt)));
    return { secret, uri: otpauthUri(secret, user.email) };
  });

  /** Step 2: the first code turns 2FA on; the answer carries the backup codes, shown only now. */
  r.post("/api/me/2fa/enable", { ...signedIn, ...codeBody }, async (req) => {
    const userId = req.user!.id;
    const [before] = await app.db.select({ on: users.totpEnabledAt }).from(users).where(eq(users.id, userId));
    if (before?.on) throw new HttpError(409, "Two-step verification is already on.");
    await checkCode(app, userId, req.body.code, { backup: false, enabling: true });
    const { codes, hashes } = newBackupCodes();
    const stored = await app.db
      .update(users)
      .set({ totpBackupCodes: hashes })
      .where(and(eq(users.id, userId), isNull(users.totpBackupCodes)))
      .returning({ id: users.id });
    if (stored.length === 0) throw new HttpError(409, "Two-step verification is already on.");
    // The person's other sessions were opened with the password alone: they now wait for a code too.
    await app.db.update(sessions).set({ mfaPending: true }).where(eq(sessions.userId, userId));
    await markSessionMfa(req);
    await recordEvent(app.db, req.log, { kind: "account.2fa_on", at: app.now(), userId });
    return { backupCodes: codes };
  });

  /** New backup codes replace the old ones; needs a current code. */
  r.post("/api/me/2fa/backup-codes", { ...signedIn, ...codeBody }, async (req) => {
    await checkCode(app, req.user!.id, req.body.code, { backup: true });
    const { codes, hashes } = newBackupCodes();
    await app.db.update(users).set({ totpBackupCodes: hashes }).where(eq(users.id, req.user!.id));
    return { backupCodes: codes };
  });

  /** Turning 2FA off needs a code, and is refused while an organization of the user requires it. */
  r.post("/api/me/2fa/disable", { ...signedIn, ...codeBody }, async (req, reply) => {
    const userId = req.user!.id;
    const requiring = await organizationsRequiring(app.db, userId);
    if (requiring.length > 0) {
      throw new HttpError(409, `${requiring[0]} requires two-step verification, so it stays on while you're a member there.`);
    }
    await checkCode(app, userId, req.body.code, { backup: true });
    await clearTwoFactor(app.db, userId);
    await recordEvent(app.db, req.log, { kind: "account.2fa_off", at: app.now(), userId });
    return reply.code(204).send();
  });

  /** The second step of signing in: an app code or a backup code finishes it (and opens the platform for an operator). */
  r.post("/api/auth/2fa/verify", { ...signedIn, ...codeBody }, async (req) => {
    if (req.twoFactor !== "code") throw new HttpError(409, "You're already signed in.");
    const used = await checkCode(app, req.user!.id, req.body.code, { backup: true });
    await markSessionMfa(req);
    if (used === "backup") req.log.info({ userId: req.user!.id }, "signed in with a backup code");
    return { ok: true };
  });
}
