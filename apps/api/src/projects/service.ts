import {
  assessmentSummary,
  candidateMaxPoints,
  validateAssessment,
  type AssessmentFile,
  type AssessmentSummary,
  type Question,
} from "@skillcheck/engine";
import { desc, eq } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import { projects } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { markMilestone } from "../usage/milestones.js";
import { TEMPLATES } from "./templates.js";

export type ProjectSummary = {
  id: string;
  name: string;
  description: string;
  archived: boolean;
  createdAt: number;
  assessment: AssessmentSummary | null;
};

export type ProjectDetail = {
  id: string;
  name: string;
  description: string;
  welcome: string;
  archived: boolean;
  createdAt: number;
  fileName: string | null;
  uploadedAt: number | null;
  assessment: AssessmentFile | null;
  linkDays: number;
};

type Row = typeof projects.$inferSelect;

export const MAX_NAME = 80;
const COPY_SUFFIX = " (copy)";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const notFound = () => new HttpError(404, "Project not found.");

export function toDetail(row: Row): ProjectDetail {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    welcome: row.welcome,
    archived: row.archived,
    createdAt: row.createdAt.getTime(),
    fileName: row.fileName,
    uploadedAt: row.uploadedAt ? row.uploadedAt.getTime() : null,
    assessment: (row.assessment as AssessmentFile | null) ?? null,
    linkDays: row.linkDays,
  };
}

function toSummary(row: Row): ProjectSummary {
  const assessment = row.assessment as AssessmentFile | null;
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    archived: row.archived,
    createdAt: row.createdAt.getTime(),
    assessment: assessment ? assessmentSummary(assessment) : null,
  };
}

async function findRow(tx: Tx, id: string, lock = false): Promise<Row> {
  // A malformed id is simply "not found"; keep it away from Postgres' uuid parser.
  if (!UUID.test(id)) throw notFound();
  const query = tx.select().from(projects).where(eq(projects.id, id));
  // Writers that rewrite the whole assessment take the row lock so concurrent edits serialize.
  const [row] = await (lock ? query.for("update") : query);
  if (!row) throw notFound();
  return row;
}

export async function getProject(tx: Tx, id: string): Promise<ProjectDetail> {
  return toDetail(await findRow(tx, id));
}

export async function listProjects(tx: Tx): Promise<ProjectSummary[]> {
  const rows = await tx.select().from(projects).orderBy(desc(projects.createdAt), desc(projects.id));
  return rows.map(toSummary);
}

export async function createProject(
  tx: Tx,
  workspaceId: string,
  now: number,
  input: { name: string; description?: string; welcome?: string; file?: { assessment: AssessmentFile; fileName: string } },
): Promise<ProjectDetail> {
  const [row] = await tx
    .insert(projects)
    .values({
      workspaceId,
      name: input.name,
      description: input.description ?? "",
      welcome: input.welcome ?? "",
      createdAt: new Date(now),
      ...(input.file && { assessment: input.file.assessment, fileName: input.file.fileName, uploadedAt: new Date(now) }),
    })
    .returning();
  return toDetail(row!);
}

export async function createFromTemplate(
  tx: Tx,
  workspaceId: string,
  now: number,
  templateId: string,
): Promise<ProjectDetail> {
  const template = TEMPLATES.find((t) => t.id === templateId);
  if (!template) throw new HttpError(404, "Template not found.");
  const project = await createProject(tx, workspaceId, now, {
    name: Array.from(template.file.title).slice(0, MAX_NAME).join("").trimEnd(),
    file: { assessment: structuredClone(template.file), fileName: `${template.id}.json` },
  });
  await markMilestone(tx, workspaceId, "first_assessment", now);
  return project;
}

export async function updateProject(
  tx: Tx,
  id: string,
  patch: { name?: string; description?: string; welcome?: string; archived?: boolean; linkDays?: number },
): Promise<ProjectDetail> {
  const current = await findRow(tx, id);
  const set = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  if (Object.keys(set).length === 0) return toDetail(current);
  const [row] = await tx.update(projects).set(set).where(eq(projects.id, id)).returning();
  return toDetail(row!);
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
      archived: false,
      linkDays: src.linkDays,
      assessment: src.assessment,
      fileName: src.fileName,
      uploadedAt: src.uploadedAt,
      createdAt: new Date(now),
    })
    .returning();
  return toDetail(row!);
}

export async function deleteProject(tx: Tx, id: string): Promise<void> {
  await findRow(tx, id);
  await tx.delete(projects).where(eq(projects.id, id));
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
): Promise<ProjectDetail> {
  const current = await findRow(tx, id, true);
  const result = validateAssessment(assessment);
  if (!result.ok) throw unusable(result.errors);
  const [row] = await tx
    .update(projects)
    .set({ assessment: result.file, fileName, uploadedAt: new Date(now) })
    .where(eq(projects.id, id))
    .returning();
  await markMilestone(tx, current.workspaceId, "first_assessment", now);
  return toDetail(row!);
}

export async function editQuestion(
  tx: Tx,
  id: string,
  questionId: string,
  now: number,
  edit: QuestionEdit,
): Promise<ProjectDetail> {
  const current = await findRow(tx, id, true);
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
    .set({ assessment: result.file, uploadedAt: new Date(now) })
    .where(eq(projects.id, id))
    .returning();
  return toDetail(row!);
}
