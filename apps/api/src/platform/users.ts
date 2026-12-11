import { and, asc, count, desc, eq, exists, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import { companyInvitations, emailTokens, memberships, referrals, sessions, users, workspaces } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { roleOf, type Role } from "../http/session.js";
import { wipeWorkspace } from "../workspaces/service.js";

export type UserStatus = "active" | "unverified" | "blocked";
export const USER_STATUSES = ["active", "unverified", "blocked"] as const;

/** A company the person belongs to; `members` counts everyone in it, the person included. */
export type PlatformUserCompany = { id: string; name: string; role: Role; members: number };

/** One person as the platform admin sees them. Deleted accounts are not listed. */
export type PlatformUser = {
  id: string;
  name: string;
  email: string;
  createdAt: number;
  lastSeenAt: number | null;
  status: UserStatus;
  /** A Vettora operator: can't be blocked or deleted here. */
  platformAdmin: boolean;
  /** Two-step verification is on. */
  twoFactor: boolean;
  companies: PlatformUserCompany[];
};

export type UserPage = {
  rows: PlatformUser[];
  total: number;
  page: number;
  pageSize: number;
  counts: { all: number; active: number; unverified: number; blocked: number };
};

export const USERS_PAGE_SIZE = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new HttpError(404, "User not found.");

const STATUS: Record<UserStatus, SQL> = {
  blocked: isNotNull(users.blockedAt),
  unverified: and(isNull(users.blockedAt), isNull(users.emailVerifiedAt))!,
  active: and(isNull(users.blockedAt), isNotNull(users.emailVerifiedAt))!,
};

const statusOf = (u: { blockedAt: Date | null; emailVerifiedAt: Date | null }): UserStatus =>
  u.blockedAt ? "blocked" : u.emailVerifiedAt ? "active" : "unverified";

/** The person's companies (deleted ones are gone with their memberships), with each company's member count. */
async function companiesOf(tx: Tx, userIds: string[]): Promise<Map<string, PlatformUserCompany[]>> {
  const byUser = new Map<string, PlatformUserCompany[]>();
  if (userIds.length === 0) return byUser;
  const m2 = sql`m2`;
  const rows = await tx
    .select({
      userId: memberships.userId,
      id: workspaces.id,
      name: workspaces.name,
      isOwner: memberships.isOwner,
      role: memberships.role,
      members: sql<number>`(select count(*)::int from ${memberships} ${m2} where ${m2}.workspace_id = ${workspaces.id})`,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(and(inArray(memberships.userId, userIds), ne(workspaces.status, "deleted")))
    .orderBy(asc(workspaces.name));
  for (const r of rows) {
    const list = byUser.get(r.userId) ?? [];
    list.push({ id: r.id, name: r.name, role: roleOf(r), members: r.members });
    byUser.set(r.userId, list);
  }
  return byUser;
}

/**
 * One page of everyone with an account, newest first. `q` matches the name, the email or a company's name. Runs under
 * withPlatform (users has no RLS; memberships and workspaces are opened by it).
 */
export async function listUsers(
  tx: Tx,
  opts: { page: number; status?: UserStatus; q?: string },
  adminEmails: string[],
): Promise<UserPage> {
  const filters: SQL[] = [isNull(users.deletedAt)];
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const inCompany = tx
      .select({ one: sql`1` })
      .from(memberships)
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(and(eq(memberships.userId, users.id), ilike(workspaces.name, pattern)));
    filters.push(or(ilike(users.name, pattern), ilike(users.email, pattern), exists(inCompany))!);
  }
  const [c] = await tx
    .select({
      all: count(),
      active: sql<number>`count(*) filter (where ${STATUS.active})::int`,
      unverified: sql<number>`count(*) filter (where ${STATUS.unverified})::int`,
      blocked: sql<number>`count(*) filter (where ${STATUS.blocked})::int`,
    })
    .from(users)
    .where(and(...filters));
  const where = and(...filters, ...(opts.status ? [STATUS[opts.status]] : []));
  const rows = await tx
    .select()
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(USERS_PAGE_SIZE)
    .offset((opts.page - 1) * USERS_PAGE_SIZE);
  const companies = await companiesOf(
    tx,
    rows.map((r) => r.id),
  );
  const counts = { all: c?.all ?? 0, active: c?.active ?? 0, unverified: c?.unverified ?? 0, blocked: c?.blocked ?? 0 };
  return {
    rows: rows.map((u) => view(u, companies.get(u.id) ?? [], adminEmails)),
    total: opts.status ? counts[opts.status] : counts.all,
    page: opts.page,
    pageSize: USERS_PAGE_SIZE,
    counts,
  };
}

type UserRow = typeof users.$inferSelect;

function view(u: UserRow, companies: PlatformUserCompany[], adminEmails: string[]): PlatformUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    createdAt: u.createdAt.getTime(),
    lastSeenAt: u.lastSeenAt?.getTime() ?? null,
    status: statusOf(u),
    platformAdmin: adminEmails.includes(u.email.toLowerCase()),
    twoFactor: u.totpEnabledAt !== null,
    companies,
  };
}

/** The person to act on, locked; refuses unknown or deleted accounts, the caller and any platform admin. */
async function target(tx: Tx, userId: string, callerId: string, adminEmails: string[]): Promise<UserRow> {
  if (!UUID.test(userId)) throw notFound();
  const [u] = await tx.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).for("update");
  if (!u) throw notFound();
  if (u.id === callerId) throw new HttpError(403, "You can't do this to your own account.");
  if (adminEmails.includes(u.email.toLowerCase())) throw new HttpError(403, "A platform admin can't be blocked or deleted.");
  return u;
}

/**
 * For a person who lost both their phone and their backup codes, after the operator checked it's them (by email): their
 * 2FA is turned off. An organization that requires 2FA then asks them to set it up again.
 */
export async function resetUserTwoFactor(tx: Tx, userId: string, callerId: string, adminEmails: string[]): Promise<PlatformUser> {
  const u = await target(tx, userId, callerId, adminEmails);
  if (!u.totpEnabledAt) throw new HttpError(409, "This person doesn't have two-step verification on.");
  const [updated] = await tx
    .update(users)
    .set({ totpSecret: null, totpEnabledAt: null, totpLastStep: null, totpBackupCodes: null })
    .where(eq(users.id, userId))
    .returning();
  // A session still waiting for the code could never finish now: it starts again from the password.
  await tx.delete(sessions).where(and(eq(sessions.userId, userId), eq(sessions.mfaPending, true)));
  const companies = await companiesOf(tx, [userId]);
  return view(updated!, companies.get(userId) ?? [], adminEmails);
}

/** Blocks (and signs out everywhere) or unblocks a person. Their companies and the other members are not affected. */
export async function setUserBlocked(
  tx: Tx,
  userId: string,
  blocked: boolean,
  callerId: string,
  adminEmails: string[],
  now: number,
): Promise<PlatformUser> {
  const u = await target(tx, userId, callerId, adminEmails);
  const [updated] = await tx
    .update(users)
    .set({ blockedAt: blocked ? (u.blockedAt ?? new Date(now)) : null })
    .where(eq(users.id, userId))
    .returning();
  if (blocked) await tx.delete(sessions).where(eq(sessions.userId, userId));
  const companies = await companiesOf(tx, [userId]);
  return view(updated!, companies.get(userId) ?? [], adminEmails);
}

/**
 * Deletes a person's account, confirmed by typing their email: they leave every company (a company where they are the
 * only member is deleted with them), their sessions and links end, and the row stays as "Deleted user" without their
 * name, email or password, so decisions they made still show who decided. Refused while they are the only owner of a
 * company that has other members.
 */
export async function deleteUser(
  tx: Tx,
  userId: string,
  confirmEmail: string,
  callerId: string,
  adminEmails: string[],
  now: number,
): Promise<{ companiesDeleted: string[] }> {
  const u = await target(tx, userId, callerId, adminEmails);
  if (confirmEmail.trim().toLowerCase() !== u.email.toLowerCase()) {
    throw new HttpError(400, "Type the person's email to confirm.");
  }
  const mine = await tx
    .select({ workspaceId: memberships.workspaceId, name: workspaces.name })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
    .orderBy(asc(memberships.workspaceId));
  const companiesDeleted: string[] = [];
  for (const { workspaceId, name } of mine) {
    // Membership and workspace writes are allowed only in that workspace's own context.
    await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    const list = await tx.select().from(memberships).where(eq(memberships.workspaceId, workspaceId)).for("update");
    const me = list.find((m) => m.userId === userId);
    if (!me) continue;
    if (list.length === 1) {
      await wipeWorkspace(tx, workspaceId, now);
      companiesDeleted.push(name);
    } else if (me.isOwner) {
      throw new HttpError(409, `${u.name} is the owner of ${name}. Make another member the owner first.`);
    } else {
      await tx.delete(memberships).where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
    }
  }
  await tx.delete(sessions).where(eq(sessions.userId, userId));
  await tx.delete(emailTokens).where(eq(emailTokens.userId, userId));
  // Invitations the platform keeps that carry the address (citext: any case). A member invitation is its company's
  // record, closed to the platform; it expires on its own.
  await tx.delete(companyInvitations).where(eq(companyInvitations.email, u.email));
  await tx.update(referrals).set({ email: null }).where(eq(referrals.email, u.email));
  await tx
    .update(users)
    .set({
      name: "Deleted user",
      email: `deleted-${userId}@deleted.invalid`,
      passwordHash: "!",
      emailVerifiedAt: null,
      blockedAt: null,
      lastSeenAt: null,
      deletedAt: new Date(now),
    })
    .where(eq(users.id, userId));
  return { companiesDeleted };
}
