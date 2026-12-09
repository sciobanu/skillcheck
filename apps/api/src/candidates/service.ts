import { asc, eq } from "drizzle-orm";
import { isUniqueViolation } from "../auth/service.js";
import type { Tx } from "../db/client.js";
import { candidates, invitations, projects } from "../db/schema.js";
import { HttpError } from "../http/errors.js";

export type ExtraTime = 0 | 25 | 50 | 100;

export type InvitationView = {
  id: string;
  projectId: string;
  projectName: string;
  state: "invited" | "not_sent" | "expired";
  sentAt: number | null;
  expiresAt: number;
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
type InvitationRow = { id: string; projectId: string; projectName: string; sentAt: Date | null; expiresAt: Date };

export const MAX_NAME = 80;
export const MAX_EMAIL = 254;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new HttpError(404, "Candidate not found.");
const emailTaken = () => new HttpError(409, "A candidate with this email already exists.");

function toInvitationView(row: InvitationRow, now: number): InvitationView {
  const expiresAt = row.expiresAt.getTime();
  const state = expiresAt <= now ? "expired" : row.sentAt === null ? "not_sent" : "invited";
  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.projectName,
    state,
    sentAt: row.sentAt ? row.sentAt.getTime() : null,
    expiresAt,
  };
}

function toView(row: Row, invites: InvitationRow[], now: number): CandidateView {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    extraTime: row.extraTime as ExtraTime,
    createdAt: row.createdAt.getTime(),
    invitations: invites.map((i) => toInvitationView(i, now)),
  };
}

async function invitationsOf(tx: Tx, candidateId: string): Promise<InvitationRow[]> {
  return tx
    .select({
      id: invitations.id,
      projectId: invitations.projectId,
      projectName: projects.name,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .where(eq(invitations.candidateId, candidateId))
    .orderBy(asc(projects.name), asc(invitations.id));
}

async function findRow(tx: Tx, id: string): Promise<Row> {
  // A malformed id is simply "not found"; keep it away from Postgres' uuid parser.
  if (!UUID.test(id)) throw notFound();
  const [row] = await tx.select().from(candidates).where(eq(candidates.id, id));
  if (!row) throw notFound();
  return row;
}

export async function listCandidates(tx: Tx, now: number): Promise<CandidateView[]> {
  const rows = await tx.select().from(candidates).orderBy(asc(candidates.name), asc(candidates.id));
  const invites = await tx
    .select({
      id: invitations.id,
      candidateId: invitations.candidateId,
      projectId: invitations.projectId,
      projectName: projects.name,
      sentAt: invitations.sentAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .orderBy(asc(projects.name), asc(invitations.id));
  return rows.map((row) =>
    toView(
      row,
      invites.filter((i) => i.candidateId === row.id),
      now,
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
    return toView(row!, [], now);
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
  return toView(row, await invitationsOf(tx, id), now);
}

export async function deleteCandidate(tx: Tx, id: string): Promise<void> {
  await findRow(tx, id);
  await tx.delete(candidates).where(eq(candidates.id, id));
}
