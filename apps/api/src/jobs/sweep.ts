import { and, asc, eq, isNull, lt, ne, sql } from "drizzle-orm";
import { notifySubmission, type NotifyDeps } from "../attempts/notify.js";
import { purgeAuthLeftovers } from "../auth/tokens.js";
import { deleteExpiredCandidates } from "../candidates/retention.js";
import { catchUpWorkspace } from "../candidates/service.js";
import { withPlatform, withWorkspace } from "../db/client.js";
import { attempts, projects, workspaces } from "../db/schema.js";
import { errorReport } from "../http/logging.js";
import { purgeOldCompanyInvitations } from "../platform/company-invites.js";
import { purgeOldEvents } from "../platform/events.js";
import { RESTORE_DAYS } from "../projects/states.js";
import { payReferrer, pendingReferralRewards, pendingReferrerShares, purgeOldReferralInvites, rewardReferral } from "../referrals/service.js";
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
  /** Projects deleted more than RESTORE_DAYS ago, erased with their invitations, attempts and reviews. */
  projectsPurged: number;
  /** Platform log events older than 3 months, deleted. */
  eventsPurged: number;
  /** Company invitations accepted, cancelled or expired more than 3 months ago, deleted. */
  companyInvitationsPurged: number;
  /** Referral invitations emailed more than 3 months ago that nobody signed up with, deleted. */
  referralInvitesPurged: number;
  /** Referral rewards due but missed at submission, paid now. */
  referralsRewarded: number;
  /** Expired sign-in sessions, deleted. */
  sessionsPurged: number;
  /** Email links (verify, reset) that expired or were used, deleted. */
  emailLinksPurged: number;
  /** Workspaces whose sweep failed (logged); the job exits 1 when there are any. */
  failed: number;
};

/** Submissions older than this are never mailed, so the first sweep after a deploy doesn't mail old results. */
const NOTIFY_WINDOW_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The hourly job: per workspace (blocked ones too, their candidates are unaffected), closes attempts whose time
 * ran out, deletes the candidates past the workspace's retention, old member invitations and the projects deleted
 * more than RESTORE_DAYS ago (candidates stay), and emails the members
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
    projectsPurged: 0,
    eventsPurged: 0,
    companyInvitationsPurged: 0,
    referralInvitesPurged: 0,
    referralsRewarded: 0,
    sessionsPurged: 0,
    emailLinksPurged: 0,
    failed: 0,
  };
  try {
    const purged = await purgeAuthLeftovers(deps.db, now);
    report.sessionsPurged = purged.sessions;
    report.emailLinksPurged = purged.emailLinks;
  } catch (err) {
    report.failed++;
    deps.log.error(errorReport(err), "sweep failed to purge old sessions and email links");
  }
  try {
    report.eventsPurged = await withPlatform(deps.db, (tx) => purgeOldEvents(tx, now));
  } catch (err) {
    report.failed++;
    deps.log.error(errorReport(err), "sweep failed to purge old platform events");
  }
  try {
    report.companyInvitationsPurged = await withPlatform(deps.db, (tx) => purgeOldCompanyInvitations(tx, now));
  } catch (err) {
    report.failed++;
    deps.log.error(errorReport(err), "sweep failed to purge old company invitations");
  }
  try {
    report.referralInvitesPurged = await withPlatform(deps.db, (tx) => purgeOldReferralInvites(tx, now));
    for (const id of await withPlatform(deps.db, pendingReferralRewards)) {
      if (await withWorkspace(deps.db, id, (tx) => rewardReferral(tx, id, now))) report.referralsRewarded++;
    }
    // Referrers whose company has since qualified (old enough, assessed a candidate itself).
    for (const s of await withPlatform(deps.db, pendingReferrerShares)) {
      await withWorkspace(deps.db, s.referrer, (tx) => payReferrer(tx, s.id, s.referrer, now));
    }
  } catch (err) {
    report.failed++;
    deps.log.error(errorReport(err), "sweep failed on referrals");
  }
  for (const { id: workspaceId } of list) {
    try {
      // Attempts are closed first, so one whose time ran out long ago counts as a submission, not as in progress.
      const { submitted, deleted, invitationsDeleted, projectsPurged, pending } = await withWorkspace(deps.db, workspaceId, async (tx) => ({
        submitted: await catchUpWorkspace(tx, now),
        deleted: await deleteExpiredCandidates(tx, workspaceId, now),
        invitationsDeleted: await deleteOldInvitations(tx, workspaceId, now),
        // Invitations, attempts and reviews cascade with the project.
        projectsPurged: (
          await tx
            .delete(projects)
            .where(and(eq(projects.status, "deleted"), lt(projects.deletedAt, new Date(now - RESTORE_DAYS * DAY_MS))))
            .returning({ id: projects.id })
        ).length,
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
      report.projectsPurged += projectsPurged;
      for (const a of pending) report.notified += await notifySubmission(deps, workspaceId, a.id);
    } catch (err) {
      report.failed++;
      deps.log.error({ ...errorReport(err), workspaceId }, "sweep failed for a workspace");
    }
  }
  return report;
}
