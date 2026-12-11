import { activitySummary, gradeAttempt, type AssessmentFile, type GradeResult } from "@skillcheck/engine";
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { catchUp, type AttemptRow } from "../attempts/service.js";
import { catchUpWorkspace, type ExtraTime } from "../candidates/service.js";
import type { Tx } from "../db/client.js";
import { attempts, candidates, invitations, projects, reviews, users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import type { ProjectStatus } from "../projects/states.js";

export type Decision = "advance" | "hold" | "reject";
export type ReviewView = { decision: Decision; note: string; decidedBy: string; decidedAt: number };
type Score = { total: number; max: number; result: "ok" | "warn" | "fail" | null };
type CandidateRef = { id: string; name: string; email: string; extraTime: ExtraTime };

export type EvaluationRow = {
  invitationId: string;
  candidate: CandidateRef;
  /** The newest attempt's status. */
  status: "not_started" | "in_progress" | "submitted";
  attempts: number;
  /** The latest submitted attempt; everything after it describes that attempt (null or empty without one). */
  attemptId: string | null;
  score: Score | null;
  sections: { id: string; points: number; max: number }[];
  review: ReviewView | null;
  startedAt: number | null;
  submittedAt: number | null;
  timeSpentMs: number | null;
  autoSubmitted: boolean;
  timeFactor: number;
  activity: ReturnType<typeof activitySummary> | null;
  fields: { title: string; value: string }[];
};

export type EvaluationsView = {
  project: { id: string; name: string; totalTimeMinutes: number | null; sectionIds: string[] };
  rows: EvaluationRow[];
};

export type EvaluationDetail = {
  attemptId: string;
  invitationId: string;
  project: { id: string; name: string; status: ProjectStatus };
  candidate: CandidateRef;
  status: "in_progress" | "submitted";
  drawn: AssessmentFile;
  answers: Record<string, string[]>;
  flags: string[];
  qtimes: Record<string, number>;
  events: AttemptRow["events"];
  /** Answers accepted after time only because the page said it had been offline. */
  offlineLateAnswers: number;
  fields: { title: string; value: string }[];
  clock: {
    startedAt: number;
    submittedAt: number | null;
    autoSubmitted: boolean;
    timeFactor: number;
    sectionTimes: Record<string, number>;
    timedOut: string[];
  };
  /** Null while the attempt is in progress. */
  grade: GradeResult | null;
  review: ReviewView | null;
  /** The invitation's other attempts, newest first. */
  previous: { attemptId: string; startedAt: number; submittedAt: number | null; score: Score | null }[];
  /** The latest attempt is submitted and no retake is waiting. */
  canRetake: boolean;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const noProject = () => new HttpError(404, "Project not found.");
const noResult = () => new HttpError(404, "Result not found.");

const candidateRef = (c: typeof candidates.$inferSelect): CandidateRef => ({
  id: c.id,
  name: c.name,
  email: c.email,
  extraTime: c.extraTime as ExtraTime,
});

/** The decisions on the given attempts, with the deciding member's name. */
async function reviewsOf(tx: Tx, attemptIds: string[]): Promise<Map<string, ReviewView>> {
  if (attemptIds.length === 0) return new Map();
  const rows = await tx
    .select({ review: reviews, name: users.name })
    .from(reviews)
    .innerJoin(users, eq(users.id, reviews.decidedBy))
    .where(inArray(reviews.attemptId, attemptIds));
  return new Map(
    rows.map(({ review: r, name }) => [
      r.attemptId,
      { decision: r.decision, note: r.note, decidedBy: name, decidedAt: r.decidedAt.getTime() },
    ]),
  );
}

function toRow(
  invitationId: string,
  candidate: typeof candidates.$inferSelect,
  /** Newest first: every attempt's status. */
  mine: Pick<AttemptRow, "status">[],
  /** The latest submitted attempt, in full. */
  a: AttemptRow | undefined,
  review: ReviewView | null,
): EvaluationRow {
  const base = {
    invitationId,
    candidate: candidateRef(candidate),
    status: mine[0]?.status ?? ("not_started" as const),
    attempts: mine.length,
  };
  if (!a) {
    return {
      ...base,
      attemptId: null,
      score: null,
      sections: [],
      review: null,
      startedAt: null,
      submittedAt: null,
      timeSpentMs: null,
      autoSubmitted: false,
      timeFactor: 1,
      activity: null,
      fields: [],
    };
  }
  const g = gradeAttempt(a.drawn, a.answers);
  const c = a.clock;
  const submittedAt = c.submittedAt ?? null;
  return {
    ...base,
    attemptId: a.id,
    score: { total: g.total, max: g.max, result: g.result },
    sections: g.sections.map((s) => ({ id: s.id, points: s.points, max: s.max })),
    review,
    startedAt: c.startedAt,
    submittedAt,
    timeSpentMs: submittedAt === null ? null : submittedAt - c.startedAt,
    autoSubmitted: c.autoSubmitted ?? false,
    timeFactor: c.timeFactor,
    activity: activitySummary(a.events, submittedAt ?? c.startedAt),
    fields: a.fields,
  };
}

/** One row per invitation of the project, ordered by candidate name; attempts whose time ran out are submitted first. */
export async function listEvaluations(tx: Tx, projectId: string, now: number): Promise<EvaluationsView> {
  await catchUpWorkspace(tx, now);
  if (!UUID.test(projectId)) throw noProject();
  const [project] = await tx
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), ne(projects.status, "deleted")));
  if (!project) throw noProject();
  const file = project.assessment as AssessmentFile | null;

  const invites = await tx
    .select({ id: invitations.id, candidate: candidates })
    .from(invitations)
    .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
    .where(eq(invitations.projectId, projectId))
    .orderBy(asc(candidates.name), asc(invitations.id));
  // Every attempt's status, but the stored assessment copy (large) only for the one graded per candidate.
  const light =
    invites.length === 0
      ? []
      : await tx
          .select({ id: attempts.id, invitationId: attempts.invitationId, status: attempts.status })
          .from(attempts)
          .where(
            inArray(
              attempts.invitationId,
              invites.map((i) => i.id),
            ),
          )
          .orderBy(desc(attempts.createdAt));
  const graded = new Set(
    invites
      .map((i) => light.find((a) => a.invitationId === i.id && a.status === "submitted")?.id)
      .filter((id): id is string => id !== undefined),
  );
  const full = graded.size === 0 ? [] : await tx.select().from(attempts).where(inArray(attempts.id, [...graded]));
  const fullById = new Map(full.map((a) => [a.id, a]));
  const byInvitation = (id: string) => light.filter((a) => a.invitationId === id);
  const latest = invites
    .map((i) => byInvitation(i.id).find((a) => a.status === "submitted")?.id)
    .filter((id): id is string => id !== undefined);
  const decided = await reviewsOf(tx, latest);

  return {
    project: {
      id: project.id,
      name: project.name,
      totalTimeMinutes: file?.totalTimeMinutes ?? null,
      sectionIds: file?.sections.map((s) => s.id) ?? [],
    },
    rows: invites.map((i) => {
      const mine = byInvitation(i.id);
      const submitted = mine.find((a) => a.status === "submitted");
      const graded = submitted ? fullById.get(submitted.id) : undefined;
      return toRow(i.id, i.candidate, mine, graded, (submitted && decided.get(submitted.id)) ?? null);
    }),
  };
}

/** Locks the attempt's invitation's attempts (newest first) and brings them up to `now`. */
async function loadAttempt(tx: Tx, attemptId: string, now: number) {
  if (!UUID.test(attemptId)) throw noResult();
  const [head] = await tx
    .select({ invitation: invitations, candidate: candidates, project: { id: projects.id, name: projects.name, status: projects.status } })
    .from(attempts)
    .innerJoin(invitations, eq(invitations.id, attempts.invitationId))
    .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    // A deleted project's results are hidden with it.
    .where(and(eq(attempts.id, attemptId), ne(projects.status, "deleted")));
  if (!head) throw noResult();
  const locked = await tx
    .select()
    .from(attempts)
    .where(eq(attempts.invitationId, head.invitation.id))
    .orderBy(desc(attempts.createdAt))
    .for("update");
  const all: AttemptRow[] = [];
  for (const a of locked) all.push(await catchUp(tx, a, now));
  const row = all.find((a) => a.id === attemptId);
  if (!row) throw noResult();
  return { ...head, all, row };
}

export async function getEvaluation(tx: Tx, attemptId: string, now: number): Promise<EvaluationDetail> {
  const { invitation, candidate, project, all, row } = await loadAttempt(tx, attemptId, now);
  const c = row.clock;
  const submitted = row.status === "submitted";
  return {
    attemptId: row.id,
    invitationId: invitation.id,
    project: { ...project, status: project.status as ProjectStatus },
    candidate: candidateRef(candidate),
    status: row.status,
    drawn: row.drawn,
    answers: row.answers,
    flags: Object.keys(row.flags),
    qtimes: row.qtimes,
    events: row.events,
    offlineLateAnswers: row.offlineLateAnswers,
    fields: row.fields,
    clock: {
      startedAt: c.startedAt,
      submittedAt: c.submittedAt ?? null,
      autoSubmitted: c.autoSubmitted ?? false,
      timeFactor: c.timeFactor,
      sectionTimes: c.sectionTimes,
      timedOut: c.timedOut,
    },
    grade: submitted ? gradeAttempt(row.drawn, row.answers) : null,
    review: submitted ? ((await reviewsOf(tx, [row.id])).get(row.id) ?? null) : null,
    previous: all
      .filter((a) => a.id !== row.id)
      .map((a) => ({
        attemptId: a.id,
        startedAt: a.clock.startedAt,
        submittedAt: a.clock.submittedAt ?? null,
        score: a.score ?? null,
      })),
    canRetake: all[0]!.status === "submitted" && all.length >= invitation.attemptsAllowed,
  };
}

/** Saves the decision on a submitted attempt, replacing any earlier one. */
export async function saveReview(
  tx: Tx,
  workspaceId: string,
  userId: string,
  attemptId: string,
  now: number,
  input: { decision: Decision; note: string },
): Promise<ReviewView> {
  const { row } = await loadAttempt(tx, attemptId, now);
  if (row.status !== "submitted") throw new HttpError(409, "This attempt isn't submitted yet.");
  const values = { decision: input.decision, note: input.note, decidedBy: userId, decidedAt: new Date(now) };
  await tx
    .insert(reviews)
    .values({ attemptId, workspaceId, ...values })
    .onConflictDoUpdate({ target: reviews.attemptId, set: values });
  return (await reviewsOf(tx, [attemptId])).get(attemptId)!;
}

export async function clearReview(tx: Tx, attemptId: string): Promise<void> {
  if (!UUID.test(attemptId)) throw noResult();
  const [row] = await tx
    .select({ id: attempts.id })
    .from(attempts)
    .innerJoin(invitations, eq(invitations.id, attempts.invitationId))
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .where(and(eq(attempts.id, attemptId), ne(projects.status, "deleted")));
  if (!row) throw noResult();
  await tx.delete(reviews).where(eq(reviews.attemptId, attemptId));
}
