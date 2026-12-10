import { gte, sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import { workspaces } from "../db/schema.js";
import { dayOf } from "../usage/milestones.js";

/** One sign-up week of the funnel (spec 5.9). Counts are of the workspaces that signed up that week. */
export type FunnelCohort = {
  /** Monday of the sign-up week, `YYYY-MM-DD`, UTC. */
  week: string;
  signups: number;
  /** The owner's email is verified (a deleted workspace has no owner left, so it doesn't count). */
  verified: number;
  firstAssessment: number;
  firstInvite: number;
  firstAssessed: number;
  /** A member used the app on a day from 21 to 27 after sign-up; null until the cohort's youngest workspace reached day 28. */
  activeWeek4: number | null;
  /** The same for days 49 to 55; null until day 56. */
  activeWeek8: number | null;
  deleted: number;
};

const DAY_MS = 24 * 3600 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Midnight UTC of the time's day. */
const startOfDay = (t: number) => Math.floor(t / DAY_MS) * DAY_MS;
/** Midnight UTC of the Monday of the time's week. */
const mondayOf = (t: number) => {
  const day = startOfDay(t);
  return day - ((new Date(day).getUTCDay() + 6) % 7) * DAY_MS;
};

// The subqueries name the outer columns as workspaces.<column> by hand: drizzle leaves columns unqualified in a
// single-table select, and inside a subquery "id" would bind to the inner table's own id.

/** Whether the workspace has activity on a day from `from` to `to` after its sign-up day (UTC dates). */
const activeBetween = (from: number, to: number) =>
  sql<boolean>`exists (
    select 1 from workspace_activity a
    where a.workspace_id = workspaces.id
      and a.day - (workspaces.created_at at time zone 'UTC')::date between ${from} and ${to}
  )`;

/**
 * The last `weeks` sign-up weeks, newest first, empty weeks included. Runs under withPlatform: it reads workspaces,
 * memberships and workspace_activity, and users (no RLS) only for the owner's verification.
 */
export async function funnel(tx: Tx, now: number, weeks = 26): Promise<FunnelCohort[]> {
  const thisWeek = mondayOf(now);
  const first = thisWeek - (weeks - 1) * WEEK_MS;
  const rows = await tx
    .select({
      createdAt: workspaces.createdAt,
      status: workspaces.status,
      firstAssessmentAt: workspaces.firstAssessmentAt,
      firstInviteAt: workspaces.firstInviteAt,
      firstAssessedAt: workspaces.firstAssessedAt,
      verified: sql<boolean>`exists (
        select 1 from memberships m join users u on u.id = m.user_id
        where m.workspace_id = workspaces.id and m.is_owner and u.email_verified_at is not null
      )`,
      active4: activeBetween(21, 27),
      active8: activeBetween(49, 55),
    })
    .from(workspaces)
    .where(gte(workspaces.createdAt, new Date(first)));

  const today = startOfDay(now);
  const cohorts: FunnelCohort[] = [];
  for (let w = thisWeek; w >= first; w -= WEEK_MS) {
    const members = rows.filter((r) => mondayOf(r.createdAt.getTime()) === w);
    // The youngest workspace's sign-up day; for an empty week, its Sunday.
    const youngest = members.length
      ? Math.max(...members.map((r) => startOfDay(r.createdAt.getTime())))
      : w + 6 * DAY_MS;
    const count = (pick: (r: (typeof rows)[number]) => unknown) => members.filter(pick).length;
    const after = (days: number, n: number) => (today - youngest >= days * DAY_MS ? n : null);
    cohorts.push({
      week: dayOf(w),
      signups: members.length,
      verified: count((r) => r.verified),
      firstAssessment: count((r) => r.firstAssessmentAt),
      firstInvite: count((r) => r.firstInviteAt),
      firstAssessed: count((r) => r.firstAssessedAt),
      activeWeek4: after(28, count((r) => r.active4)),
      activeWeek8: after(56, count((r) => r.active8)),
      deleted: count((r) => r.status === "deleted"),
    });
  }
  return cohorts;
}
