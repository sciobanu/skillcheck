import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { notifySubmission, type NotifyDeps } from "../attempts/notify.js";
import { deleteExpiredCandidates } from "../candidates/retention.js";
import { catchUpWorkspace } from "../candidates/service.js";
import { withPlatform, withWorkspace } from "../db/client.js";
import { attempts, workspaces } from "../db/schema.js";
import { errorReport } from "../http/logging.js";
import { deleteOldInvitations } from "../workspaces/service.js";

export type SweepDeps = NotifyDeps;

export type SweepReport = {
  workspaces: number;
  /** Attempts submitted because their time ran out. */
  submitted: number;
  /** Submission emails sent. */
  notified: number;
  /** Candidates deleted by the retention rule. */
  deleted: number;
  /** Member invitations accepted, cancelled or expired more than 30 days ago, deleted. */
  memberInvitationsDeleted: number;
  /** Workspaces whose sweep failed (logged); the job exits 1 when there are any. */
  failed: number;
};

/** Submissions older than this are never mailed, so the first sweep after a deploy doesn't mail old results. */
const NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The hourly job: per workspace (blocked ones too, their candidates are unaffected), closes attempts whose time
 * ran out, deletes the candidates past the workspace's retention and old member invitations, and emails the members
 * about recent submissions nobody was told of yet. Each workspace runs in its own transaction; a failing one is logged and the others continue.
 */
export async function runSweep(deps: SweepDeps): Promise<SweepReport> {
  const now = deps.now();
  const list = await withPlatform(deps.db, (tx) =>
    tx.select({ id: workspaces.id }).from(workspaces).where(ne(workspaces.status, "deleted")).orderBy(asc(workspaces.id)),
  );
  const report: SweepReport = {
    workspaces: list.length,
    submitted: 0,
    notified: 0,
    deleted: 0,
    memberInvitationsDeleted: 0,
    failed: 0,
  };
  for (const { id: workspaceId } of list) {
    try {
      // Attempts are closed first, so one whose time ran out long ago counts as a submission, not as in progress.
      const { submitted, deleted, invitationsDeleted, pending } = await withWorkspace(deps.db, workspaceId, async (tx) => ({
        submitted: await catchUpWorkspace(tx, now),
        deleted: await deleteExpiredCandidates(tx, workspaceId, now),
        invitationsDeleted: await deleteOldInvitations(tx, workspaceId, now),
        pending: await tx
          .select({ id: attempts.id })
          .from(attempts)
          .where(
            and(
              eq(attempts.status, "submitted"),
              isNull(attempts.submissionNotifiedAt),
              sql`(${attempts.clock}->>'submittedAt')::bigint >= ${now - NOTIFY_WINDOW_MS}`,
            ),
          ),
      }));
      report.submitted += submitted;
      report.deleted += deleted;
      report.memberInvitationsDeleted += invitationsDeleted;
      for (const a of pending) report.notified += await notifySubmission(deps, workspaceId, a.id);
    } catch (err) {
      report.failed++;
      deps.log.error({ ...errorReport(err), workspaceId }, "sweep failed for a workspace");
    }
  }
  return report;
}
