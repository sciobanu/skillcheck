import {
  assessmentSummary,
  candidateMaxPoints,
  validateAssessment,
  type AssessmentFile,
  type AssessmentSummary,
  type Question,
} from "@skillcheck/engine";
import { and, count, desc, eq } from "drizzle-orm";
import { onResume } from "../candidates/invitations.js";
import type { Tx } from "../db/client.js";
import { invitations, memberships, projects, users } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { NOT_ADMIN, roleOf } from "../http/session.js";
import { markMilestone } from "../usage/milestones.js";
import { nextStatus, type ProjectAction, type ProjectStatus } from "./states.js";
import { TEMPLATES } from "./templates.js";

export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  status: ProjectStatus;
  statusChangedAt: number;
  deletedAt: number | null;
  /** Invitations sent from the project. */
  candidateCount: number;
  /** The latest of created, file uploaded or edited, and state changed. */
  lastChangeAt: number;
  createdAt: number;
  assessment: AssessmentSummary | null;
};

export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  welcome: string;
  status: ProjectStatus;
  statusChangedAt: number;
  suspendedAt: number | null;
  deletedAt: number | null;
  createdAt: number;
  fileName: string | null;
  uploadedAt: number | null;
  /** The name of the member who uploaded (or last edited) the file. */
  uploadedBy: string | null;
  assessment: AssessmentFile | null;
  linkDays: number;
};

type Row = typeof projects.$inferSelect;

export const MAX_NAME = 80;
const COPY_SUFFIX = " (copy)";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new HttpError(404, "Project not found.");
const ARCHIVED = "This project is archived. Reactivate it to make changes.";
const ms = (d: Date | null) => (d ? d.getTime() : null);

/** The old `archived` column, kept in step for the revision that serves during the deploy; never read. */
const archivedFor = (status: ProjectStatus) => status === "suspended" || status === "archived" || status === "deleted";

/** A stored assessment makes a draft ready; any other state stays. */
const withFile = (row: Row, now: number) =>
  row.status === "draft" ? { status: "ready", statusChangedAt: new Date(now) } : {};

export function toDetail(row: Row, uploadedBy: string | null = null): ProjectDetail {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    welcome: row.welcome,
    status: row.status as ProjectStatus,
    statusChangedAt: row.statusChangedAt.getTime(),
    suspendedAt: ms(row.suspendedAt),
    deletedAt: ms(row.deletedAt),
    createdAt: row.createdAt.getTime(),
    fileName: row.fileName,
    uploadedAt: ms(row.uploadedAt),
    uploadedBy,
    assessment: (row.assessment as AssessmentFile | null) ?? null,
    linkDays: row.linkDays,
  };
}

/** The project as the API returns it, with the uploader's name (a deleted user shows as "Deleted user"). */
async function detail(tx: Tx, row: Row): Promise<ProjectDetail> {
  if (!row.uploadedBy) return toDetail(row);
  const [user] = await tx.select({ name: users.name }).from(users).where(eq(users.id, row.uploadedBy));
  return toDetail(row, user?.name ?? null);
}

function toSummary(row: Row, candidateCount: number): ProjectSummary {
  const assessment = row.assessment as AssessmentFile | null;
  const createdAt = row.createdAt.getTime();
  const statusChangedAt = row.statusChangedAt.getTime();
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    status: row.status as ProjectStatus,
    statusChangedAt,
    deletedAt: ms(row.deletedAt),
    candidateCount,
    lastChangeAt: Math.max(createdAt, ms(row.uploadedAt) ?? 0, statusChangedAt),
    createdAt,
    assessment: assessment ? assessmentSummary(assessment) : null,
  };
}

/** The project's row. A deleted project is "not found", except to changeStatus, which restores it. */
async function findRow(tx: Tx, id: string, lock = false, includeDeleted = false): Promise<Row> {
  // A malformed id is simply "not found"; keep it away from Postgres' uuid parser.
  if (!UUID.test(id)) throw notFound();
  const query = tx.select().from(projects).where(eq(projects.id, id));
  // Writers that rewrite the whole assessment take the row lock so concurrent edits serialize.
  const [row] = await (lock ? query.for("update") : query);
  if (!row || (row.status === "deleted" && !includeDeleted)) throw notFound();
  return row;
}

/** An archived project is read-only. */
async function findEditable(tx: Tx, id: string, lock = false): Promise<Row> {
  const row = await findRow(tx, id, lock);
  if (row.status === "archived") throw new HttpError(409, ARCHIVED);
  return row;
}

export async function getProject(tx: Tx, id: string): Promise<ProjectDetail> {
  return detail(tx, await findRow(tx, id));
}

/** Every project of the workspace, deleted ones included (the list offers their restore). */
export async function listProjects(tx: Tx): Promise<ProjectSummary[]> {
  const rows = await tx.select().from(projects).orderBy(desc(projects.createdAt), desc(projects.id));
  const counts = await tx
    .select({ projectId: invitations.projectId, n: count() })
    .from(invitations)
    .groupBy(invitations.projectId);
  const byProject = new Map(counts.map((c) => [c.projectId, c.n]));
  return rows.map((row) => toSummary(row, byProject.get(row.id) ?? 0));
}

export async function createProject(
  tx: Tx,
  workspaceId: string,
  now: number,
  input: { name: string; description?: string; welcome?: string; file?: { assessment: AssessmentFile; fileName: string } },
  userId: string,
): Promise<ProjectDetail> {
  const [row] = await tx
    .insert(projects)
    .values({
      workspaceId,
      name: input.name,
      description: input.description ?? "",
      welcome: input.welcome ?? "",
      createdAt: new Date(now),
      status: input.file ? "ready" : "draft",
      statusChangedAt: new Date(now),
      ...(input.file && { assessment: input.file.assessment, fileName: input.file.fileName, uploadedAt: new Date(now), uploadedBy: userId }),
    })
    .returning();
  return detail(tx, row!);
}

export async function createFromTemplate(
  tx: Tx,
  workspaceId: string,
  now: number,
  templateId: string,
  userId: string,
): Promise<ProjectDetail> {
  const template = TEMPLATES.find((t) => t.id === templateId);
  if (!template) throw new HttpError(404, "Template not found.");
  const project = await createProject(tx, workspaceId, now, {
    name: Array.from(template.file.title).slice(0, MAX_NAME).join("").trimEnd(),
    file: { assessment: structuredClone(template.file), fileName: `${template.id}.json` },
  }, userId);
  await markMilestone(tx, workspaceId, "first_assessment", now);
  return project;
}

export async function updateProject(
  tx: Tx,
  id: string,
  patch: { name?: string; description?: string; welcome?: string; linkDays?: number },
): Promise<ProjectDetail> {
  // Locked, so an edit can't land after a concurrent archive.
  const current = await findEditable(tx, id, true);
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (Object.keys(set).length === 0) return detail(tx, current);
  const [row] = await tx.update(projects).set(set).where(eq(projects.id, id)).returning();
  return detail(tx, row!);
}

export async function duplicateProject(tx: Tx, id: string, now: number): Promise<ProjectDetail> {
  const src = await findRow(tx, id);
  const chars = Array.from(src.name);
  const name =
    chars.length + COPY_SUFFIX.length <= MAX_NAME
      ? src.name
      : chars
          .slice(0, MAX_NAME - COPY_SUFFIX.length)
          .join("")
          .trimEnd();
  const [row] = await tx
    .insert(projects)
    .values({
      workspaceId: src.workspaceId,
      name: name + COPY_SUFFIX,
      description: src.description,
      welcome: src.welcome,
      status: src.assessment ? "ready" : "draft",
      statusChangedAt: new Date(now),
      linkDays: src.linkDays,
      assessment: src.assessment,
      fileName: src.fileName,
      uploadedAt: src.uploadedAt,
      uploadedBy: src.uploadedBy,
      createdAt: new Date(now),
    })
    .returning();
  return detail(tx, row!);
}

/**
 * Moves a project to the state the action leads to. Only the owner and the admins may: the role is read again here,
 * inside the transaction. Delete is soft; restore brings back the state before it.
 */
export async function changeStatus(
  tx: Tx,
  userId: string,
  id: string,
  action: ProjectAction,
  now: number,
): Promise<ProjectDetail> {
  const current = await findRow(tx, id, true, true);
  const [me] = await tx
    .select({ isOwner: memberships.isOwner, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, current.workspaceId), eq(memberships.userId, userId)));
  if (!me || roleOf(me) === "member") throw new HttpError(403, NOT_ADMIN);

  // A draft with an assessment counts as ready: the previous revision can still write such rows during a deploy.
  const from = (current.status === "draft" && current.assessment ? "ready" : current.status) as ProjectStatus;
  // Delete always stores the state before it; a deleted row without one is a bug, not something to guess around.
  if (current.deletedAt && !current.statusBeforeDelete) throw new Error(`Deleted project ${id} has no status before delete.`);
  const status = nextStatus(
    from,
    action,
    current.deletedAt
      ? { before: current.statusBeforeDelete as ProjectStatus, deletedAt: current.deletedAt.getTime(), now }
      : undefined,
  );
  if (action === "resume") await onResume(tx, current, now);
  const at = new Date(now);
  // suspendedAt is set on suspend and cleared by every move out of suspended; delete and restore keep it, so a
  // suspended project that is deleted and restored can still be resumed with its links extended.
  const suspendedAt = action === "suspend" ? at : action === "delete" || action === "restore" ? current.suspendedAt : null;
  const [row] = await tx
    .update(projects)
    .set({
      status,
      statusChangedAt: at,
      suspendedAt,
      archived: archivedFor(status),
      deletedAt: action === "delete" ? at : null,
      statusBeforeDelete: action === "delete" ? from : null,
    })
    .where(eq(projects.id, id))
    .returning();
  return detail(tx, row!);
}

export type QuestionEdit = {
  title: string;
  code?: string;
  type: "RADIO" | "CHECKBOX";
  options: string[];
  correctAnswers: string[];
  points: number;
  answerExplanation?: string;
};

const unusable = (errors: string[]) => new HttpError(422, "This file can't be used.", { errors });

export async function uploadAssessment(
  tx: Tx,
  id: string,
  now: number,
  fileName: string,
  assessment: unknown,
  userId: string,
): Promise<ProjectDetail> {
  const current = await findEditable(tx, id, true);
  const result = validateAssessment(assessment);
  if (!result.ok) throw unusable(result.errors);
  const [row] = await tx
    .update(projects)
    .set({ assessment: result.file, fileName, uploadedAt: new Date(now), uploadedBy: userId, ...withFile(current, now) })
    .where(eq(projects.id, id))
    .returning();
  await markMilestone(tx, current.workspaceId, "first_assessment", now);
  return detail(tx, row!);
}

export async function editQuestion(
  tx: Tx,
  id: string,
  questionId: string,
  now: number,
  edit: QuestionEdit,
  userId: string,
): Promise<ProjectDetail> {
  const current = await findEditable(tx, id, true);
  if (!current.assessment) throw new HttpError(409, "Upload the assessment first.");
  const file = structuredClone(current.assessment as AssessmentFile);
  let question: Question | undefined;
  for (const section of file.sections) {
    question = section.questions.find((q) => q.id === questionId);
    if (question) break;
  }
  if (!question) throw new HttpError(404, "Question not found.");

  question.title = edit.title;
  question.type = edit.type;
  question.options = edit.options;
  question.correctAnswers = edit.correctAnswers;
  question.points = edit.points;
  if (edit.code?.trim()) question.code = edit.code;
  else delete question.code;
  if (edit.answerExplanation?.trim()) question.answerExplanation = edit.answerExplanation;
  else delete question.answerExplanation;
  if (file.totalPoints !== undefined) file.totalPoints = candidateMaxPoints(file);

  const result = validateAssessment(file);
  if (!result.ok) throw unusable(result.errors);
  const [row] = await tx
    .update(projects)
    .set({ assessment: result.file, uploadedAt: new Date(now), uploadedBy: userId, ...withFile(current, now) })
    .where(eq(projects.id, id))
    .returning();
  return detail(tx, row!);
}
