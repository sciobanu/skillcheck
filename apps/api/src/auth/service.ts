import { randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { withContext, withUser } from "../db/client.js";
import { memberships, sessions, users, workspaces } from "../db/schema.js";
import type { Mailer } from "../email/mailer.js";
import { resetPassword, verifyEmail } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { dpaAcceptance } from "../workspaces/dpa.js";
import {
  consumeEmailToken,
  createEmailToken,
  RESET_TTL_MS,
  VERIFY_TTL_MS,
} from "./tokens.js";

export interface AuthDeps {
  db: Db;
  mailer: Mailer;
  appUrl: string;
  now: () => number;
}

const WRONG_CREDENTIALS = "Wrong email or password.";
export const ACCOUNT_BLOCKED = "This account is blocked.";
const EMAIL_TAKEN = "An account with this email already exists. Sign in instead.";

// Verified against when the email is unknown, so both failures cost one argon2 run.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hash("dummy-password-for-timing"));

const link = (deps: AuthDeps, path: string, token: string) =>
  `${deps.appUrl}${path}?token=${encodeURIComponent(token)}`;

export function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: string; cause?: unknown } | undefined; e; e = e.cause as typeof e) {
    if (e.code === "23505") return true;
  }
  return false;
}

export async function findUserByEmail(db: Db, email: string) {
  const [row] = await db.select().from(users).where(eq(users.email, email));
  return row;
}

/** The workspace of the user's oldest membership in a company that is not blocked, or null. */
export async function oldestWorkspaceId(db: Db, userId: string): Promise<string | null> {
  const [row] = await withUser(db, userId, (tx) =>
    tx
      .select({ workspaceId: memberships.workspaceId })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(and(eq(memberships.userId, userId), eq(workspaces.status, "active")))
      .orderBy(asc(memberships.createdAt))
      .limit(1),
  );
  return row?.workspaceId ?? null;
}

export async function signUp(
  deps: AuthDeps,
  input: { companyName: string; name: string; email: string; password: string },
): Promise<{ userId: string; workspaceId: string }> {
  const { db } = deps;
  if (await findUserByEmail(db, input.email)) throw new HttpError(409, EMAIL_TAKEN);

  const passwordHash = await hash(input.password);
  const userId = randomUUID();
  const workspaceId = randomUUID();
  try {
    await withContext(db, { workspaceId, userId }, async (tx) => {
      await tx.insert(users).values({ id: userId, name: input.name, email: input.email, passwordHash });
      // The sign-up form requires the box: whoever signs up accepts the agreement for the company.
      await tx.insert(workspaces).values({ id: workspaceId, name: input.companyName, ...dpaAcceptance(deps.now()) });
      await tx.insert(memberships).values({ workspaceId, userId, isOwner: true });
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, EMAIL_TAKEN);
    throw err;
  }
  return { userId, workspaceId };
}

export async function sendVerificationEmail(deps: AuthDeps, userId: string, email: string): Promise<void> {
  const token = await createEmailToken(deps.db, "verify", { email, userId }, VERIFY_TTL_MS, deps.now());
  await deps.mailer.send({ to: email, ...verifyEmail(link(deps, "/verify", token)) });
}

/** Sends a fresh verification link, unless the address is already verified. Returns whether a mail was sent. */
export async function resendVerification(deps: AuthDeps, userId: string): Promise<boolean> {
  const [user] = await deps.db.select().from(users).where(eq(users.id, userId));
  if (!user || user.emailVerifiedAt) return false;
  await sendVerificationEmail(deps, user.id, user.email);
  return true;
}

/**
 * Verifies the token's address for the signed-in account it was sent to. The click alone proves only that someone
 * reads the mailbox, not that they created the account: whoever signed up with another person's address would
 * otherwise get it verified by that person's click. A refusal leaves the link unused.
 * Returns the user's id when this call verified it, null when it already was.
 */
export async function verifyEmailToken(deps: AuthDeps, token: string, signedInUserId: string | null): Promise<string | null> {
  if (!signedInUserId) throw new HttpError(401, "Sign in to confirm your email address.");
  return deps.db.transaction(async (tx) => {
    const row = await consumeEmailToken(tx, "verify", token, deps.now());
    if (!row.userId) throw new HttpError(400, "This link has expired or was already used.");
    if (row.userId !== signedInUserId) {
      throw new HttpError(403, "This link is for another account. Sign out, then sign in with the account it was sent to.");
    }
    const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
    if (user && !user.emailVerifiedAt) {
      await tx.update(users).set({ emailVerifiedAt: new Date(deps.now()) }).where(eq(users.id, row.userId));
      return row.userId;
    }
    return null;
  });
}

/** Returns the user id and current workspace to sign in with, or throws the generic 401. */
export async function checkCredentials(
  deps: AuthDeps,
  email: string,
  password: string,
): Promise<{ userId: string; workspaceId: string | null }> {
  const user = await findUserByEmail(deps.db, email);
  const ok = await verify(user ? user.passwordHash : await getDummyHash(), password).catch(() => false);
  if (!user || !ok) throw new HttpError(401, WRONG_CREDENTIALS);
  if (user.blockedAt) throw new HttpError(403, ACCOUNT_BLOCKED);
  return { userId: user.id, workspaceId: await oldestWorkspaceId(deps.db, user.id) };
}

/**
 * Emails a reset link when the account exists. The send is not awaited, so the answer takes as long for an unknown
 * address as for a known one; a failed send goes to `onSendError`.
 */
export async function requestPasswordReset(deps: AuthDeps, email: string, onSendError: (err: unknown) => void): Promise<void> {
  const user = await findUserByEmail(deps.db, email);
  if (!user) return;
  const token = await createEmailToken(deps.db, "reset", { email: user.email, userId: user.id }, RESET_TTL_MS, deps.now());
  deps.mailer.send({ to: user.email, ...resetPassword(link(deps, "/reset/confirm", token)) }).catch(onSendError);
}

/** Consumes the token, sets the password and ends every session of the user. */
export async function confirmPasswordReset(
  deps: AuthDeps,
  token: string,
  password: string,
): Promise<{ userId: string; workspaceId: string | null }> {
  const passwordHash = await hash(password);
  const userId = await deps.db.transaction(async (tx) => {
    const row = await consumeEmailToken(tx, "reset", token, deps.now());
    if (!row.userId) throw new HttpError(400, "This link has expired or was already used.");
    const [user] = await tx.select().from(users).where(eq(users.id, row.userId));
    if (user?.blockedAt) throw new HttpError(403, ACCOUNT_BLOCKED);
    // Following the emailed reset link proves the owner reads this mailbox.
    await tx
      .update(users)
      .set({ passwordHash, emailVerifiedAt: user?.emailVerifiedAt ?? new Date(deps.now()) })
      .where(eq(users.id, row.userId));
    await tx.delete(sessions).where(eq(sessions.userId, row.userId));
    return row.userId;
  });
  return { userId, workspaceId: await oldestWorkspaceId(deps.db, userId) };
}
