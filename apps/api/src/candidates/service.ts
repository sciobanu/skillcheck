import { and, asc, desc, eq, inArray, ne, notExists, sql } from "drizzle-orm";
import { catchUp } from "../attempts/service.js";
import { isUniqueViolation } from "../auth/service.js";
import type { Tx } from "../db/client.js";
import { attempts, candidates, invitations, projects, reviews, users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import type { Decision } from "../evaluations/service.js";

export type ExtraTime = 0 | 25 | 50 | 100;

export type InvitationView = {
  id: string;
  projectId: string;
  projectName: string;
  /** `scheduled`: opens by itself at `opensAt`; `waiting`: a manual start nobody has pressed yet. */
  state: "scheduled" | "waiting" | "invited" | "not_sent" | "expired" | "in_progress" | "submitted";
  sentAt: number | null;
  expiresAt: number;
  /** When the candidate may begin: a set time, or when a manual start was pressed. Null: at once, or still waiting. */
  opensAt: number | null;
  coordinator: { id: string; name: string } | null;
  attempts: number;
  retakesLeft: number;
  /** The latest submitted attempt. */
  score: { total: number; max: number; result: "ok" | "warn" | "fail" | null } | null;
  submittedAt: number | null;
  /** The review of the latest submitted attempt. */
  decision: Decision | null;
};

export type CandidateView = {
  id: string;
  name: string;
  email: string;
  extraTime: ExtraTime;
  createdAt: number;
  invitations: InvitationView[];
};

type Row = typeof candidates.$inferSelect;
type InvitationRow = {
  id: string;
  projectId: string;
  projectName: string;
  sentAt: Date | null;
  expiresAt: Date;
  opensAt: Date | null;
  manualStart: boolean;
  coordinatorId: string | null;
  coordinatorName: string | null;
  attemptsAllowed: number;
};
/** The few attempt columns an invitation's view needs (never the drawn questions or answers). */
type AttemptSummary = Pick<typeof attempts.$inferSelect, "id" | "invitationId" | "status" | "score" | "clock" | "createdAt">;

export const MAX_NAME = 80;
export const MAX_EMAIL = 254;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new HttpError(404, "Candidate not found.");
const emailTaken = () => new HttpError(409, "A candidate with this email already exists.");

/** `mine` are the invitation's attempts, newest first. */
export function toInvitationView(
  row: InvitationRow,
  mine: AttemptSummary[],
  now: number,
  decisions: Map<string, Decision> = new Map(),
): InvitationView {
  const expiresAt = row.expiresAt.getTime();
  const lastSubmitted = mine.find((a) => a.status === "submitted");
  let state: InvitationView["state"];
  if (mine.some((a) => a.status === "in_progress")) state = "in_progress";
  else if (mine.length > 0 && mine.length >= row.attemptsAllowed) state = "submitted";
  else if (expiresAt <= now) state = "expired";
  else if (row.manualStart && row.opensAt === null) state = "waiting";
  else if (row.opensAt && row.opensAt.getTime() > now) state = "scheduled";
  else state = row.sentAt === null ? "not_sent" : "invited";
  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.projectName,
    state,
    sentAt: row.sentAt ? row.sentAt.getTime() : null,
    expiresAt,
    opensAt: row.opensAt ? row.opensAt.getTime() : null,
    coordinator: row.coordinatorId ? { id: row.coordinatorId, name: row.coordinatorName ?? "" } : null,
    attempts: mine.length,
    retakesLeft: Math.max(0, row.attemptsAllowed - mine.length),
    score: lastSubmitted?.score ?? null,
    submittedAt: lastSubmitted?.clock.submittedAt ?? null,
    decision: (lastSubmitted && decisions.get(lastSubmitted.id)) || null,
  };
}

/** Turns invitation rows into views, reading their attempts (newest first) in one query. */
export async function invitationViews(tx: Tx, rows: InvitationRow[], now: number): Promise<InvitationView[]> {
  if (rows.length === 0) return [];
  const all: AttemptSummary[] = await tx
    .select({
      id: attempts.id,
      invitationId: attempts.invitationId,
      status: attempts.status,
      score: attempts.score,
      clock: attempts.clock,
      createdAt: attempts.createdAt,
    })
    .from(attempts)
    .where(
      inArray(
        attempts.invitationId,
        rows.map((r) => r.id),
      ),
    )
    .orderBy(desc(attempts.createdAt));
  // Only the latest submitted attempt of each invitation is reviewed in the view.
  const latest = rows.flatMap((r) => {
    const a = all.find((x) => x.invitationId === r.id && x.status === "submitted");
    return a ? [a.id] : [];
  });
  const decided =
    latest.length === 0
      ? []
      : await tx.select({ attemptId: reviews.attemptId, decision: reviews.decision }).from(reviews).where(inArray(reviews.attemptId, latest));
  const decisions = new Map<string, Decision>(decided.map((d) => [d.attemptId, d.decision]));
  return rows.map((r) =>
    toInvitationView(
      r,
      all.filter((a) => a.invitationId === r.id),
      now,
      decisions,
    ),
  );
}

function toView(row: Row, invites: InvitationView[]): CandidateView {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    extraTime: row.extraTime as ExtraTime,
    createdAt: row.createdAt.getTime(),
    invitations: invites,
  };
}

/** Invitations with their project's name; the one select shared by every view that lists them. */
export function selectInvitations(tx: Tx) {
  return tx
    .select({
      id: invitations.id,
      candidateId: invitations.candidateId,
      projectId: invitations.projectId,
      projectName: projects.name,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
      opensAt: invitations.opensAt,
      manualStart: invitations.manualStart,
      coordinatorId: invitations.coordinatorId,
      coordinatorName: users.name,
      attemptsAllowed: invitations.attemptsAllowed,
    })
    .from(invitations)
    // A deleted project's invitations are hidden with it.
    .innerJoin(projects, and(eq(projects.id, invitations.projectId), ne(projects.status, "deleted")))
    .leftJoin(users, eq(users.id, invitations.coordinatorId));
}

const byProject = [asc(projects.name), asc(invitations.id)] as const;

async function invitationsOf(tx: Tx, candidateId: string): Promise<InvitationRow[]> {
  return selectInvitations(tx)
    .where(eq(invitations.candidateId, candidateId))
    .orderBy(...byProject);
}

async function findRow(tx: Tx, id: string): Promise<Row> {
  // A malformed id is simply "not found"; keep it away from Postgres' uuid parser.
  if (!UUID.test(id)) throw notFound();
  const [row] = await tx.select().from(candidates).where(eq(candidates.id, id));
  if (!row) throw notFound();
  return row;
}

/**
 * Closes every in-progress attempt whose time ran out, so no list shows one as running. Locks the rows first
 * (see catchUp). Returns how many it submitted.
 */
export async function catchUpWorkspace(tx: Tx, now: number): Promise<number> {
  const running = await tx
    .select()
    .from(attempts)
    .where(eq(attempts.status, "in_progress"))
    .orderBy(asc(attempts.id))
    .for("update");
  let submitted = 0;
  for (const row of running) if ((await catchUp(tx, row, now)).status === "submitted") submitted++;
  return submitted;
}

export async function listCandidates(tx: Tx, now: number): Promise<CandidateView[]> {
  await catchUpWorkspace(tx, now);
  const rows = await tx.select().from(candidates).orderBy(asc(candidates.name), asc(candidates.id));
  const inviteRows = await selectInvitations(tx).orderBy(...byProject);
  const views = await invitationViews(tx, inviteRows, now);
  return rows.map((row) =>
    toView(
      row,
      views.filter((_, i) => inviteRows[i]!.candidateId === row.id),
    ),
  );
}

export async function createCandidate(
  tx: Tx,
  workspaceId: string,
  now: number,
  input: { name: string; email: string; extraTime: ExtraTime },
): Promise<CandidateView> {
  try {
    const [row] = await tx
      .insert(candidates)
      .values({ workspaceId, ...input, createdAt: new Date(now) })
      .returning();
    return toView(row!, []);
  } catch (err) {
    if (isUniqueViolation(err)) throw emailTaken();
    throw err;
  }
}

export async function updateCandidate(
  tx: Tx,
  id: string,
  now: number,
  patch: { name?: string; email?: string; extraTime?: ExtraTime },
): Promise<CandidateView> {
  const current = await findRow(tx, id);
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  let row = current;
  if (Object.keys(set).length > 0) {
    try {
      [row] = await tx.update(candidates).set(set).where(eq(candidates.id, id)).returning() as [Row];
    } catch (err) {
      if (isUniqueViolation(err)) throw emailTaken();
      throw err;
    }
  }
  // A link mailed to the old address stops working (it may be someone else's inbox); the reviewer sends a new one.
  // Not for an assessment in progress, which keeps its link.
  if (patch.email !== undefined && patch.email.toLowerCase() !== current.email.toLowerCase()) {
    const running = tx
      .select({ id: attempts.invitationId })
      .from(attempts)
      .where(and(eq(attempts.invitationId, invitations.id), eq(attempts.status, "in_progress")));
    await tx
      .update(invitations)
      .set({ linkVersion: sql`${invitations.linkVersion} + 1`, sentAt: null })
      .where(and(eq(invitations.candidateId, id), notExists(running)));
  }
  return toView(row, await invitationViews(tx, await invitationsOf(tx, id), now));
}

export async function deleteCandidate(tx: Tx, id: string): Promise<void> {
  await findRow(tx, id);
  await tx.delete(candidates).where(eq(candidates.id, id));
}

/** Deletes the workspace's candidate with this email (any case), if there is one; everything else cascades. */
export async function eraseCandidate(tx: Tx, workspaceId: string, email: string): Promise<void> {
  await tx.delete(candidates).where(and(eq(candidates.workspaceId, workspaceId), eq(candidates.email, email)));
}
