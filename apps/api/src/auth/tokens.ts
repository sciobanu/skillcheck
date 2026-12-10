import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Db, Tx } from "../db/client.js";
import { emailTokens, sessions } from "../db/schema.js";
import { HttpError } from "../http/errors.js";

export type EmailTokenRow = typeof emailTokens.$inferSelect;
export type EmailTokenPurpose = EmailTokenRow["purpose"];

export const VERIFY_TTL_MS = 48 * 3600 * 1000;
export const RESET_TTL_MS = 3600 * 1000;
export const MEMBER_INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

const hashToken = (raw: string) => createHash("sha256").update(raw).digest("hex");

export interface EmailTokenFields {
  email: string;
  userId?: string;
  workspaceId?: string;
  invitedBy?: string;
}

/** Stores the SHA-256 of a fresh random token and returns the raw token (for the link). */
export async function createEmailToken(
  db: Db | Tx,
  purpose: EmailTokenPurpose,
  fields: EmailTokenFields,
  ttlMs: number,
  now: number = Date.now(),
): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await db.insert(emailTokens).values({
    id: hashToken(raw),
    purpose,
    email: fields.email,
    userId: fields.userId ?? null,
    workspaceId: fields.workspaceId ?? null,
    invitedBy: fields.invitedBy ?? null,
    expiresAt: new Date(now + ttlMs),
  });
  return raw;
}

/** Atomically marks the token used; unknown, wrong-purpose, expired or used tokens all fail alike. */
export async function consumeEmailToken(
  db: Db | Tx,
  purpose: EmailTokenPurpose,
  raw: string,
  now: number,
): Promise<EmailTokenRow> {
  const [row] = await db
    .update(emailTokens)
    .set({ usedAt: new Date(now) })
    .where(
      and(
        eq(emailTokens.id, hashToken(raw)),
        eq(emailTokens.purpose, purpose),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, new Date(now)),
      ),
    )
    .returning();
  if (!row) throw new HttpError(400, "This link has expired or was already used.");
  return row;
}

/** Reads a live token without using it up; fails exactly like consumeEmailToken. */
export async function peekEmailToken(
  db: Db | Tx,
  purpose: EmailTokenPurpose,
  raw: string,
  now: number,
): Promise<EmailTokenRow> {
  const [row] = await db
    .select()
    .from(emailTokens)
    .where(
      and(
        eq(emailTokens.id, hashToken(raw)),
        eq(emailTokens.purpose, purpose),
        isNull(emailTokens.usedAt),
        gt(emailTokens.expiresAt, new Date(now)),
      ),
    );
  if (!row) throw new HttpError(400, "This link has expired or was already used.");
  return row;
}

/** Deletes expired sessions, and email links that expired or were used (they hold the address). */
export async function purgeAuthLeftovers(db: Db, now: number): Promise<{ sessions: number; emailLinks: number }> {
  const at = new Date(now);
  const gone = await db.delete(sessions).where(lt(sessions.expiresAt, at)).returning({ id: sessions.id });
  const links = await db
    .delete(emailTokens)
    .where(or(lt(emailTokens.expiresAt, at), isNotNull(emailTokens.usedAt)))
    .returning({ id: emailTokens.id });
  return { sessions: gone.length, emailLinks: links.length };
}
