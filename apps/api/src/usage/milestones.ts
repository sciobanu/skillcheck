import { and, eq, isNull } from "drizzle-orm";
import { withWorkspace, type Db, type Tx } from "../db/client.js";
import { workspaceActivity, workspaces } from "../db/schema.js";

export type Milestone = "first_assessment" | "first_invite" | "first_assessed";

const COLUMNS = {
  first_assessment: "firstAssessmentAt",
  first_invite: "firstInviteAt",
  first_assessed: "firstAssessedAt",
} as const;

/**
 * Sets the workspace's funnel milestone unless it is already set. Runs in the caller's workspace transaction; once
 * set, the UPDATE matches no row, so it takes no lock on the workspace.
 */
export async function markMilestone(tx: Tx, workspaceId: string, m: Milestone, now: number): Promise<void> {
  const key = COLUMNS[m];
  const col = workspaces[key];
  await tx
    .update(workspaces)
    .set({ [key]: new Date(now) })
    .where(and(eq(workspaces.id, workspaceId), isNull(col)));
}

/** The UTC day of an epoch-millisecond time, as `YYYY-MM-DD`. */
export const dayOf = (now: number) => new Date(now).toISOString().slice(0, 10);

// The last day this process recorded for each workspace, so a busy member costs one insert a day.
const recorded = new Map<string, string>();

/** Records that a member used the app today (UTC). Idempotent; the caller must not let a failure fail its request. */
export async function recordActivity(db: Db, workspaceId: string, now: number): Promise<void> {
  const day = dayOf(now);
  if (recorded.get(workspaceId) === day) return;
  await withWorkspace(db, workspaceId, (tx) => tx.insert(workspaceActivity).values({ workspaceId, day }).onConflictDoNothing());
  recorded.set(workspaceId, day);
}
