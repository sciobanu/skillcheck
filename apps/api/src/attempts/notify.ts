import { and, eq, isNull, ne } from "drizzle-orm";
import { withWorkspace, type Db } from "../db/client.js";
import { attempts, candidates, invitations, memberships, projects, users, workspaces } from "../db/schema.js";
import type { Mailer } from "../email/mailer.js";
import { submissionReceived } from "../email/templates.js";

/** Where a job writes its log lines; the server passes `app.log`. */
export type JobLog = {
  info(fields: object, message: string): void;
  error(fields: object, message: string): void;
};

export type NotifyDeps = { db: Db; mailer: Mailer; appUrl: string; now: () => number; log: JobLog };

/**
 * Emails the workspace's members who have the switch on that a candidate submitted. The attempt is claimed first
 * (a conditional UPDATE), so parallel calls send it once. Returns the number of emails sent.
 */
export async function notifySubmission(deps: NotifyDeps, workspaceId: string, attemptId: string): Promise<number> {
  const claimedAt = new Date(deps.now());
  const info = await withWorkspace(deps.db, workspaceId, async (tx) => {
    const [claimed] = await tx
      .update(attempts)
      .set({ submissionNotifiedAt: claimedAt })
      .where(and(eq(attempts.id, attemptId), eq(attempts.status, "submitted"), isNull(attempts.submissionNotifiedAt)))
      .returning({ invitationId: attempts.invitationId, score: attempts.score, clock: attempts.clock });
    if (!claimed) return null;
    const [about] = await tx
      .select({ workspace: workspaces.name, candidate: candidates.name, project: projects.name })
      .from(invitations)
      .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
      // A submission on a project deleted meanwhile isn't announced: its results are hidden with it.
      .innerJoin(projects, and(eq(projects.id, invitations.projectId), ne(projects.status, "deleted")))
      .innerJoin(workspaces, eq(workspaces.id, invitations.workspaceId))
      .where(eq(invitations.id, claimed.invitationId));
    const members = await tx
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.notifySubmissions, true)));
    return about ? { ...claimed, ...about, emails: members.map((m) => m.email) } : null;
  });
  if (!info) return 0;

  const mail = submissionReceived(
    info.workspace,
    info.candidate,
    info.project,
    { total: info.score?.total ?? 0, max: info.score?.max ?? 0 },
    info.clock.autoSubmitted ?? false,
    `${deps.appUrl}/app/evaluations/${attemptId}`,
  );
  let sent = 0;
  // One failed send must not stop the others; only the error code is logged, never the address.
  for (const to of info.emails) {
    try {
      await deps.mailer.send({ to, ...mail });
      sent++;
    } catch (err) {
      const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
      deps.log.error({ code, responseCode, workspaceId }, "submission email failed");
    }
  }
  // Trade-off: only a send that failed for every member is retried (by the next sweep); a partial failure or a
  // crash between the claim and the sends stays at most once, rather than tracking each recipient.
  if (sent === 0 && info.emails.length > 0) {
    await withWorkspace(deps.db, workspaceId, (tx) =>
      tx
        .update(attempts)
        .set({ submissionNotifiedAt: null })
        .where(and(eq(attempts.id, attemptId), eq(attempts.submissionNotifiedAt, claimedAt))),
    );
  }
  return sent;
}
