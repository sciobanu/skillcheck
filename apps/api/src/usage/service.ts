import { and, eq, gte, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withWorkspace, type Tx } from "../db/client.js";
import { invitations, memberships, users, usage, workspaces } from "../db/schema.js";
import { capReached } from "../email/templates.js";
import { HttpError } from "../http/errors.js";

export type Usage = {
  month: string;
  started: number;
  cap: number;
  /** Referral credits left; one is used per start once the cap is reached. */
  credits: number;
  /** Starts this month paid with a credit. */
  creditsUsed: number;
  /** No start is possible this month: the cap is reached and no credit is left. */
  reached: boolean;
  invitesSent: number;
  inviteLimit: number;
};

export const INVITES_PER_CANDIDATE = 10;
/** Invitation emails a day for a company in its first NEW_COMPANY_DAYS (countInviteEmail). */
export const NEW_COMPANY_INVITES_PER_DAY = 25;
const NEW_COMPANY_DAYS = 7;
const DAY_MS = 86_400_000;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** The UTC calendar month of an epoch-millisecond time, as `YYYY-MM`. */
export function monthOf(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}

async function capOf(tx: Tx, workspaceId: string): Promise<number> {
  return (await limitsOf(tx, workspaceId)).cap;
}

async function limitsOf(tx: Tx, workspaceId: string): Promise<{ cap: number; credits: number }> {
  const [w] = await tx
    .select({ cap: workspaces.monthlyCap, credits: workspaces.credits })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return w ?? { cap: 0, credits: 0 };
}

async function ensureRow(tx: Tx, workspaceId: string, month: string): Promise<void> {
  await tx.insert(usage).values({ workspaceId, month }).onConflictDoNothing();
}

export async function getUsage(tx: Tx, workspaceId: string, now: number): Promise<Usage> {
  const month = monthOf(now);
  const { cap, credits } = await limitsOf(tx, workspaceId);
  const [row] = await tx
    .select({ started: usage.started, invitesSent: usage.invitesSent, creditsUsed: usage.creditsUsed })
    .from(usage)
    .where(sql`${usage.workspaceId} = ${workspaceId} and ${usage.month} = ${month}`);
  const started = row?.started ?? 0;
  return {
    month,
    started,
    cap,
    credits,
    creditsUsed: row?.creditsUsed ?? 0,
    reached: started >= cap && credits <= 0,
    invitesSent: row?.invitesSent ?? 0,
    inviteLimit: cap * INVITES_PER_CANDIDATE,
  };
}

/**
 * Counts one candidate start while the month is under the cap, or else uses one referral credit. The conditional
 * UPDATEs keep parallel starts exact. justReached: this start used the last one available, cap and credits.
 */
export async function countStart(
  tx: Tx,
  workspaceId: string,
  now: number,
): Promise<{ counted: boolean; justReached: boolean }> {
  const month = monthOf(now);
  await ensureRow(tx, workspaceId, month);
  const rows = await tx.execute<{ started: number; cap: number }>(sql`
    update usage set started = started + 1
    where workspace_id = ${workspaceId} and month = ${month}
      and started < (select monthly_cap from workspaces where id = ${workspaceId})
    returning started, (select monthly_cap from workspaces where id = ${workspaceId}) as cap`);
  const row = rows[0];
  if (row) {
    const justReached = row.started === row.cap && (await limitsOf(tx, workspaceId)).credits <= 0;
    return { counted: true, justReached };
  }
  const [paid] = await tx
    .update(workspaces)
    .set({ credits: sql`${workspaces.credits} - 1` })
    .where(sql`${workspaces.id} = ${workspaceId} and ${workspaces.credits} > 0`)
    .returning({ credits: workspaces.credits });
  if (!paid) return { counted: false, justReached: false };
  await tx.execute(sql`
    update usage set credits_used = credits_used + 1 where workspace_id = ${workspaceId} and month = ${month}`);
  return { counted: true, justReached: paid.credits === 0 };
}

export async function countInviteEmail(tx: Tx, workspaceId: string, now: number): Promise<void> {
  // A company in its first week sends at most NEW_COMPANY_INVITES_PER_DAY a day: a throwaway sign-up can't use the
  // monthly allowance in one go to mail strangers.
  const [w] = await tx.select({ createdAt: workspaces.createdAt }).from(workspaces).where(eq(workspaces.id, workspaceId));
  if (w && w.createdAt.getTime() > now - NEW_COMPANY_DAYS * DAY_MS) {
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(invitations)
      .where(and(eq(invitations.workspaceId, workspaceId), gte(invitations.sentAt, new Date(now - DAY_MS))))) as [{ n: number }];
    if (n >= NEW_COMPANY_INVITES_PER_DAY) {
      throw new HttpError(
        429,
        `A new organization can send ${NEW_COMPANY_INVITES_PER_DAY} invitation emails a day in its first week. Try again tomorrow.`,
      );
    }
  }
  const month = monthOf(now);
  await ensureRow(tx, workspaceId, month);
  const rows = await tx.execute(sql`
    update usage set invites_sent = invites_sent + 1
    where workspace_id = ${workspaceId} and month = ${month}
      and invites_sent < (select monthly_cap from workspaces where id = ${workspaceId}) * ${INVITES_PER_CANDIDATE}
    returning invites_sent`);
  if (rows.length === 0) {
    const limit = (await capOf(tx, workspaceId)) * INVITES_PER_CANDIDATE;
    const nextMonthName = MONTH_NAMES[(new Date(now).getUTCMonth() + 1) % 12]!;
    throw new HttpError(
      429,
      `This organization has sent this month's maximum of ${limit} invitation emails. You can send more from 1 ${nextMonthName}.`,
    );
  }
}

/** Emails every member once a month when the cap is reached. */
export async function notifyCapReached(app: FastifyInstance, workspaceId: string, now: number): Promise<void> {
  const month = monthOf(now);
  const date = new Date(now);
  const monthName = `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
  const nextMonthName = MONTH_NAMES[(date.getUTCMonth() + 1) % 12]!;

  const info = await withWorkspace(app.db, workspaceId, async (tx) => {
    await ensureRow(tx, workspaceId, month);
    const claimed = await tx.execute(sql`
      update usage set cap_notified_at = now()
      where workspace_id = ${workspaceId} and month = ${month} and cap_notified_at is null
      returning 1`);
    if (claimed.length === 0) return null;
    const [w] = await tx
      .select({ name: workspaces.name, cap: workspaces.monthlyCap })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    const members = await tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId));
    return w ? { ...w, emails: members.map((m) => m.email) } : null;
  });
  if (!info) return;

  const mail = capReached(info.name, info.cap, monthName, nextMonthName, `${app.config.appUrl}/app/candidates`);
  // One failed send must not stop the others; only the error code is logged, never the address.
  for (const to of info.emails) {
    try {
      await app.mailer.send({ to, ...mail });
    } catch (err) {
      const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
      app.log.error({ code, responseCode, workspaceId }, "cap-reached email failed");
    }
  }
}
