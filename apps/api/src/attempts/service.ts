import {
  advanceByClock,
  drawAssessment,
  gradeAttempt,
  publicIntro,
  seededRng,
  startClock,
  timeFactorOf,
  type AssessmentFile,
  type AttemptClock,
  type PublicIntro,
} from "@skillcheck/engine";
import { randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { isUniqueViolation } from "../auth/service.js";
import { readLink } from "../candidates/links.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { attempts, candidates, invitations, projects, workspaces } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { countStart, getUsage, notifyCapReached } from "../usage/service.js";

export const DEFAULT_PRIVACY_NOTICE =
  "Your answers, the time you spend and whether you leave this page during the assessment are recorded. They are shared only with the hiring team for this role, used only to evaluate your application, and deleted when the hiring process ends. You can ask the hiring team for a copy or for deletion at any time.";

export type AttemptRow = typeof attempts.$inferSelect;
export type TakeState = "available" | "in_progress" | "submitted" | "expired" | "closed" | "unavailable";

export type TakeView = {
  workspaceName: string;
  projectName: string;
  candidateName: string;
  state: TakeState;
  welcome: string;
  privacyNotice: string;
  timeFactor: 1 | 1.25 | 1.5 | 2;
  intro: PublicIntro | null;
  submittedAt: number | null;
  autoSubmitted: boolean;
};

type ExtraTime = 0 | 25 | 50 | 100;

/** What a candidate is told when the link can't start an attempt. */
const REFUSAL: Record<Exclude<TakeState, "available">, string> = {
  in_progress: "You have already started this assessment. Open your link again to continue.",
  submitted: "You have already submitted this assessment.",
  expired: "This link has expired. Ask the hiring team for a new one.",
  closed: "This assessment is closed.",
  unavailable: "This assessment isn't available right now. The hiring team has been told.",
};

const invalidLink = () =>
  new HttpError(404, "This link isn't valid. Check that you copied all of it, or ask the hiring team for a new one.");

/**
 * Brings a stored attempt up to `now`: sections and the whole test that ran out of time are closed, and a
 * submission by time is graded and saved. Returns the updated row.
 */
export async function catchUp(tx: Tx, row: AttemptRow, now: number): Promise<AttemptRow> {
  if (row.status !== "in_progress") return row;
  const stored: AttemptClock = { ...row.clock, timedOut: row.clock.timedOut ?? [] };
  const { clock, changed } = advanceByClock(row.drawn, stored, now);
  if (!changed) return row;
  const patch: Partial<typeof attempts.$inferInsert> = { clock };
  if (clock.status === "submitted") {
    const g = gradeAttempt(row.drawn, row.answers);
    patch.status = "submitted";
    patch.score = { total: g.total, max: g.max, result: g.result };
  }
  const [updated] = await tx.update(attempts).set(patch).where(eq(attempts.id, row.id)).returning();
  return updated!;
}

type Resolved = {
  view: TakeView;
  invitation: typeof invitations.$inferSelect;
  candidate: typeof candidates.$inferSelect;
  file: AssessmentFile | null;
};

/** Reads one invitation (inside the token's workspace) and decides what the candidate may do. */
async function resolve(
  tx: Tx,
  workspaceId: string,
  invitationId: string,
  now: number,
  lock: boolean,
): Promise<Resolved | null> {
  const q = tx
    .select({ invitation: invitations, candidate: candidates, project: projects })
    .from(invitations)
    .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .where(eq(invitations.id, invitationId));
  const [row] = await (lock ? q.for("update", { of: invitations }) : q);
  if (!row) return null;
  const { invitation, candidate, project } = row;
  const [w] = await tx
    .select({ name: workspaces.name, privacyNotice: workspaces.privacyNotice })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));

  const all = await tx
    .select()
    .from(attempts)
    .where(eq(attempts.invitationId, invitationId))
    .orderBy(desc(attempts.createdAt));
  const active = all.find((a) => a.status === "in_progress");
  const caught = active ? await catchUp(tx, active, now) : undefined;
  const latest = caught?.status === "submitted" ? caught : all.find((a) => a.id !== active?.id);
  const file = project.assessment as AssessmentFile | null;

  let state: TakeState;
  if (caught?.status === "in_progress") state = "in_progress";
  else if ((caught ?? latest)?.status === "submitted" && all.length >= invitation.attemptsAllowed) state = "submitted";
  else if (project.archived || !file) state = "closed";
  else if (invitation.expiresAt.getTime() <= now) state = "expired";
  else if ((await getUsage(tx, workspaceId, now)).reached) state = "unavailable";
  else state = "available";

  const done = state === "submitted" ? (caught ?? latest)!.clock : null;
  return {
    invitation,
    candidate,
    file,
    view: {
      workspaceName: w?.name ?? "",
      projectName: project.name,
      candidateName: candidate.name,
      state,
      welcome: project.welcome,
      privacyNotice: w?.privacyNotice || DEFAULT_PRIVACY_NOTICE,
      timeFactor: timeFactorOf(candidate.extraTime as ExtraTime),
      intro: state === "available" && file ? publicIntro(file) : null,
      submittedAt: done?.submittedAt ?? null,
      autoSubmitted: done?.autoSubmitted ?? false,
    },
  };
}

/** The public take view: verify the MAC first, then read only inside the workspace the token names. */
export async function takeView(app: FastifyInstance, token: string): Promise<TakeView> {
  const link = readLink(app.config.sessionSecret, token);
  if (!link) throw invalidLink();
  const now = app.now();
  const r = await withWorkspace(app.db, link.workspaceId, (tx) =>
    resolve(tx, link.workspaceId, link.invitationId, now, false),
  );
  if (!r) throw invalidLink();
  return r.view;
}

class CapRefused extends Error {}

/** Starts an attempt: one transaction that locks the invitation, rechecks the state and counts the start. */
export async function beginAttempt(
  app: FastifyInstance,
  token: string,
  body: { fields: string[] },
): Promise<{ attemptId: string }> {
  const link = readLink(app.config.sessionSecret, token);
  if (!link) throw invalidLink();
  const now = app.now();
  let justReached = false;
  try {
    const attemptId = await withWorkspace(app.db, link.workspaceId, async (tx) => {
      const r = await resolve(tx, link.workspaceId, link.invitationId, now, true);
      if (!r) throw invalidLink();
      if (r.view.state !== "available") throw new HttpError(409, REFUSAL[r.view.state]);
      const file = r.file!;

      const fields = (file.candidateFields ?? []).map((d, i) => {
        const value = (body.fields[i] ?? "").trim();
        if (d.required && value === "") throw new HttpError(400, `Fill in ${d.title}.`);
        return { title: d.title, value };
      });

      const counted = await countStart(tx, link.workspaceId, now);
      if (!counted.counted) throw new CapRefused();
      justReached = counted.justReached;

      const seed = randomBytes(16).toString("hex");
      try {
        const [a] = await tx
          .insert(attempts)
          .values({
            workspaceId: r.invitation.workspaceId,
            invitationId: r.invitation.id,
            seed,
            drawn: drawAssessment(file, seededRng(seed)),
            clock: startClock(now, timeFactorOf(r.candidate.extraTime as ExtraTime)),
            fields,
            consentAt: new Date(now),
            status: "in_progress",
          })
          .returning({ id: attempts.id });
        return a!.id;
      } catch (err) {
        // The invitation lock makes this unreachable; the partial unique index is the second line of defence.
        if (isUniqueViolation(err)) throw new HttpError(409, REFUSAL.in_progress);
        throw err;
      }
    });
    if (justReached) await notifyCapReached(app, link.workspaceId, now);
    return { attemptId };
  } catch (err) {
    if (err instanceof CapRefused) {
      await notifyCapReached(app, link.workspaceId, now);
      throw new HttpError(409, REFUSAL.unavailable);
    }
    throw err;
  }
}
