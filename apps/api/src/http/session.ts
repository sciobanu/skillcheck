import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "../config.js";
import { withContext, withUser, withWorkspace, type Db } from "../db/client.js";
import { memberships, sessions, users, workspaces } from "../db/schema.js";
import { recordActivity } from "../usage/milestones.js";
import { HttpError } from "./errors.js";

export const WORKSPACE_BLOCKED = "This organization's access is blocked.";

/** False for a company the platform admin blocked (or one that does not exist). */
export async function isWorkspaceActive(db: Db, workspaceId: string): Promise<boolean> {
  const [row] = await withWorkspace(db, workspaceId, (tx) =>
    tx.select({ status: workspaces.status }).from(workspaces).where(eq(workspaces.id, workspaceId)),
  );
  return row?.status === "active";
}

/** A member's role in an organization. The owner is the membership with is_owner; their stored role is ignored. */
export type Role = "owner" | "admin" | "member";

export const roleOf = (m: { isOwner: boolean; role: string }): Role =>
  m.isOwner ? "owner" : m.role === "admin" ? "admin" : "member";

export const NOT_ADMIN = "Only admins can do this.";

export const SESSION_COOKIE = "sc_session";
const SESSION_MS = 30 * 24 * 3600 * 1000;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

export const EMAIL_NOT_CONFIRMED = "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one.";

/**
 * What a signed-in account whose email isn't confirmed may still call: its own details, the sign-in and confirmation
 * routes, joining through an invitation, and the public routes (candidate links, previews). Everything else answers
 * 403 EMAIL_NOT_CONFIRMED.
 */
const OPEN_BEFORE_CONFIRMED = [/^\/api\/me$/, /^\/api\/auth\//, /^\/api\/take\//, /^\/api\/health$/, /^\/api\/members\/(join-preview|accept)$/, /^\/api\/company-invite\//, /^\/api\/referrals\/code\//];
const openBeforeConfirmed = (route: string | undefined) => !route || !route.startsWith("/api/") || OPEN_BEFORE_CONFIRMED.some((r) => r.test(route));

/** Where a session stands with two-step verification (2FA). */
export type TwoFactorState = "ok" | "code" | "setup";

export const TWO_FACTOR_CODE = "Enter the code from your authenticator app to finish signing in.";
export const TWO_FACTOR_SETUP = "Your organization requires two-step verification (2FA). Set it up to keep using Vettora.";

/**
 * What a session may still call before the sign-in code ("code") or, when an organization requires 2FA and the person
 * has none, before setting it up ("setup"): its own details, the auth routes (the code step, signing out, signing in
 * again) and the public routes. "setup" also opens the setup itself and joining through an invitation. Everything else
 * answers 403 with `twoFactor` set, and the pages show the code step or the setup.
 */
const OPEN_WHILE_CODE = [/^\/api\/me$/, /^\/api\/auth\//, /^\/api\/take\//, /^\/api\/health$/, /^\/api\/logos?\//];
const OPEN_WHILE_SETUP = [
  ...OPEN_WHILE_CODE,
  /^\/api\/me\/2fa\/(setup|enable)$/,
  /^\/api\/members\/(join-preview|accept)$/,
  /^\/api\/company-invite\//,
  /^\/api\/referrals\/code\//,
];
const openWhile = (state: TwoFactorState, route: string | undefined) =>
  state === "ok" || !route || !route.startsWith("/api/") || (state === "code" ? OPEN_WHILE_CODE : OPEN_WHILE_SETUP).some((r) => r.test(route));

/** Names of the user's active organizations that require 2FA, oldest membership first. */
export async function organizationsRequiring(db: Db, userId: string): Promise<string[]> {
  const rows = await withUser(db, userId, (tx) =>
    tx
      .select({ name: workspaces.name })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(and(eq(memberships.userId, userId), eq(workspaces.status, "active"), isNotNull(workspaces.requireTwoFactorAt)))
      .orderBy(asc(memberships.createdAt)),
  );
  return rows.map((r) => r.name);
}

declare module "fastify" {
  interface FastifyInstance {
    db: Db;
    config: Config;
    now: () => number;
  }
  interface FastifyRequest {
    user: SessionUser | null;
    workspaceId: string | null;
    /** The caller's role in the current workspace; set by requireMember. */
    role: Role | null;
    /** When this session last entered an authenticator code. */
    mfaAt: Date | null;
    /** "code": signed in with the password only; "setup": an organization requires 2FA and the user has none. */
    twoFactor: TwoFactorState;
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const SEEN_EVERY_MS = 15 * 60 * 1000;
// When this process last wrote each user's last_seen_at, so a busy user costs one update per quarter hour.
const seen = new Map<string, number>();

/** Records when a signed-in user last used the app (for the platform's All users), at most once per quarter hour. */
async function recordSeen(db: Db, userId: string, now: number): Promise<void> {
  const last = seen.get(userId);
  if (last !== undefined && now - last < SEEN_EVERY_MS && now >= last) return;
  await db.update(users).set({ lastSeenAt: new Date(now) }).where(eq(users.id, userId));
  seen.set(userId, now);
}

/** Decorates the app and adds the preHandler that loads the session from the cookie. */
export function registerSession(app: FastifyInstance): void {
  app.decorateRequest("user", null);
  app.decorateRequest("workspaceId", null);
  app.decorateRequest("role", null);
  app.decorateRequest("mfaAt", null);
  app.decorateRequest("twoFactor", "ok");

  app.addHook("preHandler", async (req) => {
    const raw = req.cookies[SESSION_COOKIE];
    if (!raw) return;
    const unsigned = req.unsignCookie(raw);
    if (!unsigned.valid) return;
    const [row] = await app.db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        emailVerifiedAt: users.emailVerifiedAt,
        workspaceId: sessions.currentWorkspaceId,
        mfaAt: sessions.mfaAt,
        mfaPending: sessions.mfaPending,
        totpEnabledAt: users.totpEnabledAt,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(
        and(
          eq(sessions.id, hashToken(unsigned.value)),
          gt(sessions.expiresAt, new Date(app.now())),
          // Blocking and deleting end the sessions too; this also covers one created in between.
          isNull(users.blockedAt),
          isNull(users.deletedAt),
        ),
      );
    if (!row) return;
    req.user = { id: row.id, name: row.name, email: row.email };
    if (!row.emailVerifiedAt && !openBeforeConfirmed(req.routeOptions.url)) throw new HttpError(403, EMAIL_NOT_CONFIRMED);
    req.mfaAt = row.mfaAt;
    req.twoFactor = row.mfaPending
      ? "code"
      : !row.totpEnabledAt && row.emailVerifiedAt && (await organizationsRequiring(app.db, row.id)).length > 0
        ? "setup"
        : "ok";
    if (!openWhile(req.twoFactor, req.routeOptions.url)) {
      throw new HttpError(403, req.twoFactor === "code" ? TWO_FACTOR_CODE : TWO_FACTOR_SETUP, { twoFactor: req.twoFactor });
    }
    try {
      await recordSeen(app.db, row.id, app.now());
    } catch (err) {
      req.log.error({ code: (err as { code?: unknown }).code }, "last seen not recorded");
    }
    // A blocked company counts as no current workspace, like one the user was removed from.
    req.workspaceId = row.workspaceId && (await isWorkspaceActive(app.db, row.workspaceId)) ? row.workspaceId : null;
  });
}

export async function requireUser(req: FastifyRequest): Promise<void> {
  if (!req.user) throw new HttpError(401, "Sign in required");
}

export async function requireMember(req: FastifyRequest): Promise<void> {
  if (!req.user) throw new HttpError(401, "Sign in required");
  const workspaceId = req.workspaceId;
  if (!workspaceId) throw new HttpError(403, "Not a member of this organization");
  const userId = req.user.id;
  const rows = await withContext(req.server.db, { workspaceId, userId }, (tx) =>
    tx
      .select({ isOwner: memberships.isOwner, role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId))),
  );
  if (rows.length === 0) throw new HttpError(403, "Not a member of this organization");
  req.role = roleOf(rows[0]!);
  // For the funnel's "active in week N"; a failure here must never fail the member's request.
  try {
    await recordActivity(req.server.db, workspaceId, req.server.now());
  } catch (err) {
    req.log.error({ code: (err as { code?: unknown }).code, workspaceId }, "activity not recorded");
  }
}

/** A member who is the owner or an admin. The services check the role again inside their transaction. */
export async function requireAdmin(req: FastifyRequest): Promise<void> {
  await requireMember(req);
  if (req.role !== "owner" && req.role !== "admin") throw new HttpError(403, NOT_ADMIN);
}

/** The Vettora operator: a verified user whose email is in PLATFORM_ADMIN_EMAILS. */
export async function isPlatformAdmin(app: FastifyInstance, user: SessionUser): Promise<boolean> {
  if (!app.config.platformAdminEmails.includes(user.email.toLowerCase())) return false;
  const [row] = await app.db
    .select({ verifiedAt: users.emailVerifiedAt })
    .from(users)
    .where(eq(users.id, user.id));
  return !!row?.verifiedAt;
}

/** The operator, before the authenticator code: for setting up the authenticator and entering a code. */
export async function requireOperator(req: FastifyRequest): Promise<void> {
  if (!req.user) throw new HttpError(401, "Sign in required");
  if (!(await isPlatformAdmin(req.server, req.user))) throw new HttpError(403, "Not allowed.");
}

/** How long an authenticator code opens the platform for, in one session. */
export const PLATFORM_MFA_MS = 12 * 3600 * 1000;

/** "ok" when this session entered a code in the last 12 hours, else what the operator must do; null for anyone else. */
export async function platformMfaState(req: FastifyRequest): Promise<"ok" | "code" | "setup" | null> {
  if (!req.user || !(await isPlatformAdmin(req.server, req.user))) return null;
  const at = req.mfaAt?.getTime();
  if (at !== undefined && req.server.now() - at <= PLATFORM_MFA_MS) return "ok";
  const [row] = await req.server.db.select({ enabledAt: users.totpEnabledAt }).from(users).where(eq(users.id, req.user.id));
  return row?.enabledAt ? "code" : "setup";
}

/** The operator, with an authenticator code entered in this session in the last 12 hours. */
export async function requirePlatformAdmin(req: FastifyRequest): Promise<void> {
  await requireOperator(req);
  const state = await platformMfaState(req);
  if (state === "setup") throw new HttpError(403, "Set up an authenticator app to use the platform.", { mfa: "setup" });
  if (state === "code") throw new HttpError(403, "Enter the code from your authenticator app.", { mfa: "code" });
}

/** Records that this session entered an authenticator code now. */
export async function markSessionMfa(req: FastifyRequest): Promise<void> {
  const raw = req.cookies[SESSION_COOKIE];
  const unsigned = raw ? req.unsignCookie(raw) : null;
  if (!unsigned?.valid) throw new HttpError(401, "Sign in required");
  await req.server.db
    .update(sessions)
    .set({ mfaAt: new Date(req.server.now()), mfaPending: false })
    .where(eq(sessions.id, hashToken(unsigned.value)));
}

export async function issueSession(
  reply: FastifyReply,
  userId: string,
  workspaceId: string | null,
): Promise<void> {
  const app = reply.server;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(app.now() + SESSION_MS);
  // With 2FA on, the password alone opens nothing: the session waits for the code (a password reset included).
  const [user] = await app.db.select({ totpEnabledAt: users.totpEnabledAt }).from(users).where(eq(users.id, userId));
  await app.db.insert(sessions).values({
    id: hashToken(token),
    userId,
    currentWorkspaceId: workspaceId,
    expiresAt,
    mfaPending: !!user?.totpEnabledAt,
  });
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: app.config.appUrl.startsWith("https://"),
    expires: expiresAt,
    signed: true,
  });
}

export async function clearSession(reply: FastifyReply): Promise<void> {
  const app = reply.server;
  const raw = reply.request.cookies[SESSION_COOKIE];
  if (raw) {
    const unsigned = reply.request.unsignCookie(raw);
    if (unsigned.valid) {
      await app.db.delete(sessions).where(eq(sessions.id, hashToken(unsigned.value)));
    }
  }
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
}

/** Points the request's current session at another workspace. */
export async function setCurrentWorkspace(req: FastifyRequest, workspaceId: string): Promise<void> {
  const raw = req.cookies[SESSION_COOKIE];
  const unsigned = raw ? req.unsignCookie(raw) : null;
  if (!unsigned?.valid) throw new HttpError(401, "Sign in required");
  await req.server.db
    .update(sessions)
    .set({ currentWorkspaceId: workspaceId })
    .where(eq(sessions.id, hashToken(unsigned.value)));
}
