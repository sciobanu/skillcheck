import {
  acceptsStoredAnswer,
  advanceByClock,
  deadlines,
  drawAssessment,
  gradeAttempt,
  nextSection,
  publicIntro,
  publicSection,
  seededRng,
  startClock,
  submit,
  timeFactorOf,
  type ActivityEvent,
  type AssessmentFile,
  type AttemptClock,
  type PublicIntro,
  type PublicSection,
  dayOf,
  isDateField,
} from "@skillcheck/engine";
import { randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { isUniqueViolation } from "../auth/service.js";
import { linkSecrets, readLink } from "../candidates/links.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { attempts, candidates, invitations, projects, workspaces } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { notifySubmission } from "./notify.js";
import { markMilestone } from "../usage/milestones.js";
import { tryRewardReferral } from "../referrals/service.js";
import { countStart, getUsage, notifyCapReached } from "../usage/service.js";
import { logoUrl, type StoredLogo } from "../workspaces/logo.js";

export const DEFAULT_PRIVACY_NOTICE =
  "Your answers and the time you spend are recorded, and so is what you do on this page during the assessment: leaving or closing it, copying, pasting, selecting text and pressing a screen capture key. They are shared only with the hiring team for this role, used only to evaluate your application, and kept for the period the company has set, then deleted. You can ask the hiring team for a copy or for deletion at any time.";

export type AttemptRow = typeof attempts.$inferSelect;
/** `waiting`: not open yet, at a set time (`opensAt`) or until the hiring team starts it (`opensAt` null). */
export type TakeState = "available" | "waiting" | "in_progress" | "submitted" | "paused" | "expired" | "closed" | "unavailable";

export type TakeView = {
  workspaceName: string;
  projectName: string;
  candidateName: string;
  state: TakeState;
  welcome: string;
  privacyNotice: string;
  brandColor: string;
  logoUrl: string | null;
  timeFactor: 1 | 1.25 | 1.5 | 2;
  intro: PublicIntro | null;
  submittedAt: number | null;
  autoSubmitted: boolean;
  /** When the submitted attempt started: names it, so the page can send answers still on the device to the right one. */
  startedAt: number | null;
  /** While waiting: when it opens, or null when the hiring team starts it by hand. */
  opensAt: number | null;
  /** The server's time, so a countdown doesn't depend on the candidate's clock. */
  now: number;
};

type ExtraTime = 0 | 25 | 50 | 100;

/** What a candidate is told when the link can't start an attempt. */
const REFUSAL: Record<Exclude<TakeState, "available">, string> = {
  waiting: "This assessment hasn't opened yet.",
  in_progress: "You have already started this assessment. Open your link again to continue.",
  submitted: "You have already submitted this assessment.",
  paused: "This assessment is paused. Try again later.",
  expired: "This link has expired. Ask the hiring team for a new one.",
  closed: "This assessment is closed.",
  unavailable: "This assessment isn't available right now. The hiring team has been told.",
};

function scoreOf(row: Pick<AttemptRow, "drawn" | "answers">) {
  const g = gradeAttempt(row.drawn, row.answers);
  return { total: g.total, max: g.max, result: g.result };
}

const invalidLink = () =>
  new HttpError(404, "This link isn't valid. Check that you copied all of it, or ask the hiring team for a new one.");

/**
 * Brings a stored attempt up to `now`: sections and the whole test that ran out of time are closed, and a
 * submission by time is graded and saved. Returns the updated row. The row must have been loaded with
 * FOR UPDATE in this transaction (so the grade sees every saved answer); only clock, status and score are written.
 */
export async function catchUp(tx: Tx, row: AttemptRow, now: number): Promise<AttemptRow> {
  if (row.status !== "in_progress") return row;
  const { clock, changed } = advanceByClock(row.drawn, row.clock, now);
  if (!changed) return row;
  const patch: Partial<typeof attempts.$inferInsert> = { clock };
  if (clock.status === "submitted") {
    patch.status = "submitted";
    patch.score = scoreOf(row);
  }
  const [updated] = await tx.update(attempts).set(patch).where(eq(attempts.id, row.id)).returning();
  // Submitted by time: the milestone takes the moment the time ran out, not the moment it was noticed.
  if (clock.status === "submitted") {
    await markMilestone(tx, row.workspaceId, "first_assessed", clock.submittedAt ?? now);
    await tryRewardReferral(tx, row.workspaceId, now);
  }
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
  linkVersion: number,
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
  // A link from before the latest resend is no longer this invitation's link.
  if (!row || row.invitation.linkVersion !== linkVersion) return null;
  const { invitation, candidate, project } = row;
  const [w] = await tx
    .select({
      name: workspaces.name,
      privacyNotice: workspaces.privacyNotice,
      brandColor: workspaces.brandColor,
      logo: workspaces.logo,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));

  const all = await tx
    .select()
    .from(attempts)
    .where(eq(attempts.invitationId, invitationId))
    .orderBy(desc(attempts.createdAt))
    .for("update");
  const active = all.find((a) => a.status === "in_progress");
  const caught = active ? await catchUp(tx, active, now) : undefined;
  const latest = caught?.status === "submitted" ? caught : all.find((a) => a.id !== active?.id);
  const file = project.assessment as AssessmentFile | null;

  let state: TakeState;
  if (caught?.status === "in_progress") state = "in_progress";
  else if ((caught ?? latest)?.status === "submitted" && all.length >= invitation.attemptsAllowed) state = "submitted";
  // Only an active project starts attempts; one already in progress or submitted is shown whatever the state.
  else if (project.status === "suspended") state = "paused";
  else if (project.status !== "active" || !file) state = "closed";
  else if (invitation.expiresAt.getTime() <= now) state = "expired";
  else if ((invitation.manualStart && invitation.opensAt === null) || (invitation.opensAt && invitation.opensAt.getTime() > now)) {
    state = "waiting";
  }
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
      brandColor: w?.brandColor ?? "",
      logoUrl: logoUrl(workspaceId, (w?.logo ?? null) as StoredLogo | null),
      timeFactor: timeFactorOf(candidate.extraTime as ExtraTime),
      intro: (state === "available" || state === "waiting") && file ? publicIntro(file) : null,
      submittedAt: done?.submittedAt ?? null,
      autoSubmitted: done?.autoSubmitted ?? false,
      startedAt: done?.startedAt ?? null,
      opensAt: state === "waiting" ? (invitation.opensAt?.getTime() ?? null) : null,
      now,
    },
  };
}

/** The public take view: verify the MAC first, then read only inside the workspace the token names. */
export async function takeView(app: FastifyInstance, token: string): Promise<TakeView> {
  const link = readLink(linkSecrets(app.config), token);
  if (!link) throw invalidLink();
  const now = app.now();
  const r = await withWorkspace(app.db, link.workspaceId, (tx) =>
    resolve(tx, link.workspaceId, link.invitationId, link.version, now, false),
  );
  if (!r) throw invalidLink();
  return r.view;
}

/** The cap email is best effort: a failure here must not turn an answered request into a 500. */
async function notifyQuietly(app: FastifyInstance, workspaceId: string, now: number): Promise<void> {
  try {
    await notifyCapReached(app, workspaceId, now);
  } catch (err) {
    app.log.error({ code: (err as { code?: string }).code }, "cap notification failed");
  }
}

class CapRefused extends Error {}

/** Starts an attempt: one transaction that locks the invitation, rechecks the state and counts the start. */
export async function beginAttempt(
  app: FastifyInstance,
  token: string,
  body: { fields: string[] },
): Promise<{ attemptId: string }> {
  const link = readLink(linkSecrets(app.config), token);
  if (!link) throw invalidLink();
  const now = app.now();
  let justReached = false;
  try {
    const attemptId = await withWorkspace(app.db, link.workspaceId, async (tx) => {
      const r = await resolve(tx, link.workspaceId, link.invitationId, link.version, now, true);
      if (!r) throw invalidLink();
      if (r.view.state !== "available") throw new HttpError(409, REFUSAL[r.view.state]);
      const file = r.file!;

      const fields = (file.candidateFields ?? []).map((d, i) => {
        // A date field isn't shown to the candidate: it gets the day they begin.
        const value = isDateField(d.title) ? dayOf(now) : (body.fields[i] ?? "").trim();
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
    if (justReached) await notifyQuietly(app, link.workspaceId, now);
    return { attemptId };
  } catch (err) {
    if (err instanceof CapRefused) {
      await notifyQuietly(app, link.workspaceId, now);
      throw new HttpError(409, REFUSAL.unavailable);
    }
    throw err;
  }
}

export type AttemptView = {
  status: "in_progress" | "submitted";
  serverNow: number;
  sectionIndex: number;
  section: PublicSection | null;
  deadlines: { section: number; total: number } | null;
  answers: Record<string, string[]>;
  flags: string[];
  submittedAt: number | null;
  autoSubmitted: boolean;
  /** When the attempt started (server time): names this attempt among the invitation's attempts. */
  startedAt: number;
};

const noAttempt = () => new HttpError(404, "This assessment hasn't started.");

/** What the candidate's page may see now: only the current section's questions, answers and flags. */
function attemptView(row: AttemptRow, now: number): AttemptView {
  const c = row.clock;
  const base = {
    status: row.status,
    serverNow: now,
    sectionIndex: c.sectionIndex,
    submittedAt: c.submittedAt ?? null,
    autoSubmitted: c.autoSubmitted ?? false,
    startedAt: c.startedAt,
  };
  if (row.status === "submitted") return { ...base, section: null, deadlines: null, answers: {}, flags: [] };
  const ids = row.drawn.sections[c.sectionIndex]!.questions.map((q) => q.id);
  return {
    ...base,
    section: publicSection(row.drawn, c.sectionIndex),
    deadlines: deadlines(row.drawn, c),
    answers: Object.fromEntries(ids.filter((id) => row.answers[id]).map((id) => [id, row.answers[id]!])),
    flags: ids.filter((id) => row.flags[id]),
  };
}

/**
 * Runs one step of the attempt flow: verifies the link, then inside the token's workspace locks the invitation's
 * in-progress (else latest) attempt, brings it up to date and hands it to `fn`.
 */
async function withAttempt<R>(
  app: FastifyInstance,
  token: string,
  fn: (tx: Tx, row: AttemptRow, now: number) => Promise<R>,
): Promise<R> {
  const link = readLink(linkSecrets(app.config), token);
  if (!link) throw invalidLink();
  const now = app.now();
  return withWorkspace(app.db, link.workspaceId, async (tx) => {
    const [inv] = await tx
      .select({ linkVersion: invitations.linkVersion })
      .from(invitations)
      .where(eq(invitations.id, link.invitationId));
    if (!inv || inv.linkVersion !== link.version) throw invalidLink();
    const all = await tx
      .select()
      .from(attempts)
      .where(eq(attempts.invitationId, link.invitationId))
      .orderBy(desc(attempts.createdAt))
      .for("update");
    const row = all.find((a) => a.status === "in_progress") ?? all[0];
    if (!row) throw noAttempt();
    return fn(tx, await catchUp(tx, row, now), now);
  });
}

const update = async (tx: Tx, row: AttemptRow, patch: Partial<typeof attempts.$inferInsert>) =>
  (await tx.update(attempts).set(patch).where(eq(attempts.id, row.id)).returning())[0]!;

export async function getAttempt(app: FastifyInstance, token: string): Promise<AttemptView> {
  return withAttempt(app, token, async (_tx, row, now) => attemptView(row, now));
}

export type SaveBody = {
  sectionIndex: number;
  offline: boolean;
  answers: Record<string, string[]>;
  times?: Record<string, number>;
};
const MAX_QUESTION_MS = 3_600_000;
const badAnswers = () => new HttpError(400, "These answers don't match the questions.");

export async function saveAnswers(
  app: FastifyInstance,
  token: string,
  body: SaveBody,
): Promise<{ accepted: string[]; rejected: string[]; view: AttemptView }> {
  return withAttempt(app, token, async (tx, row, now) => {
    const section = row.drawn.sections[body.sectionIndex];
    if (!section) throw badAnswers();
    const questions = new Map(section.questions.map((q) => [q.id, q]));
    for (const [id, given] of Object.entries(body.answers)) {
      const q = questions.get(id);
      if (!q || new Set(given).size !== given.length) throw badAnswers();
      if (!given.every((o) => q.options.includes(o)) || (q.type === "RADIO" && given.length > 1)) throw badAnswers();
    }
    const ids = Object.keys(body.answers);
    if (!acceptsStoredAnswer(row.drawn, row.clock, body.sectionIndex, now, body.offline)) {
      return { accepted: [], rejected: ids, view: attemptView(row, now) };
    }
    const answers = { ...row.answers };
    for (const id of ids) {
      if (body.answers[id]!.length === 0) delete answers[id];
      else answers[id] = body.answers[id]!;
    }
    const qtimes = { ...row.qtimes };
    for (const [id, ms] of Object.entries(body.times ?? {})) {
      if (questions.has(id) && ms >= 0 && ms <= MAX_QUESTION_MS) qtimes[id] = (qtimes[id] ?? 0) + ms;
    }
    const patch: Partial<typeof attempts.$inferInsert> = { answers, qtimes };
    // The page's own word that it was offline is what let these in: the reviewers see how many.
    if (body.offline && !acceptsStoredAnswer(row.drawn, row.clock, body.sectionIndex, now, false)) {
      patch.offlineLateAnswers = row.offlineLateAnswers + ids.length;
    }
    // An answer counted after the test was closed by time changes the score of the stored submission.
    if (row.status === "submitted") patch.score = scoreOf({ drawn: row.drawn, answers });
    const saved = await update(tx, row, patch);
    return { accepted: ids, rejected: [], view: attemptView(saved, now) };
  });
}

export async function setFlag(
  app: FastifyInstance,
  token: string,
  body: { questionId: string; flagged: boolean },
): Promise<AttemptView> {
  return withAttempt(app, token, async (tx, row, now) => {
    const current = row.status === "in_progress" ? row.drawn.sections[row.clock.sectionIndex]! : null;
    if (!current?.questions.some((q) => q.id === body.questionId)) {
      throw new HttpError(400, "This question can't be flagged now.");
    }
    const flags = { ...row.flags };
    if (body.flagged) flags[body.questionId] = true;
    else delete flags[body.questionId];
    return attemptView(await update(tx, row, { flags }), now);
  });
}

const MAX_EVENTS = 400;

export async function addEvents(
  app: FastifyInstance,
  token: string,
  events: ActivityEvent[],
): Promise<void> {
  await withAttempt(app, token, async (tx, row, now) => {
    if (row.status !== "in_progress") return;
    const room = MAX_EVENTS - row.events.length;
    if (room <= 0) return;
    const stamped = events
      .slice(0, room)
      .map((e) => ({ t: Math.min(Math.max(e.t, row.clock.startedAt), now), k: e.k, s: row.clock.sectionIndex }));
    await update(tx, row, { events: [...row.events, ...stamped] });
  });
}

/** Moves to the next section. A stale index, a submitted attempt or the last section leave everything as it is. */
export async function goNext(app: FastifyInstance, token: string, sectionIndex: number): Promise<AttemptView> {
  return withAttempt(app, token, async (tx, row, now) => {
    const last = row.drawn.sections.length - 1;
    if (row.status !== "in_progress" || sectionIndex !== row.clock.sectionIndex || sectionIndex >= last) {
      return attemptView(row, now);
    }
    return attemptView(await update(tx, row, { clock: nextSection(row.drawn, row.clock, now) }), now);
  });
}

/** Submits from the last section and scores the attempt; then emails the members (the sweep retries what this misses). */
export async function submitAttempt(app: FastifyInstance, token: string, sectionIndex: number): Promise<AttemptView> {
  const { view, submitted } = await withAttempt(app, token, async (tx, row, now) => {
    if (row.status !== "in_progress" || sectionIndex !== row.clock.sectionIndex) {
      return { view: attemptView(row, now), submitted: null };
    }
    if (sectionIndex !== row.drawn.sections.length - 1) throw new HttpError(400, "This isn't the last section.");
    const clock = submit(row.drawn, row.clock, now, false);
    const saved = await update(tx, row, { clock, status: "submitted", score: scoreOf(row) });
    await markMilestone(tx, row.workspaceId, "first_assessed", now);
    await tryRewardReferral(tx, row.workspaceId, now, app.log);
    return { view: attemptView(saved, now), submitted: saved };
  });
  if (submitted) {
    const deps = { db: app.db, mailer: app.mailer, appUrl: app.config.appUrl, now: app.now, log: app.log };
    // Best effort: the candidate's submission is saved whatever happens to the email.
    try {
      await notifySubmission(deps, submitted.workspaceId, submitted.id);
    } catch (err) {
      app.log.error({ code: (err as { code?: string }).code }, "submission notification failed");
    }
  }
  return view;
}
