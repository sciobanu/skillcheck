import type { EvaluationRow, EvaluationsView } from "../../api";
import { dur } from "../take/format";
import { slug } from "../projects/download";
import { DECISION_LABEL, RESULT_LABEL, extraTime, percent } from "./labels";

type Value = string | number | null | undefined;

/** Quotes a cell holding `"`, `,`, `;` or a new line. */
export function csvValue(v: Value): string {
  const s = String(v ?? "");
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Text people typed (names, emails, notes): a leading `=`, `+`, `-`, `@`, tab or CR gets a `'` so spreadsheets
 * don't run it. The app's own values (scores, times, dates, labels) are written as they are.
 */
const typed = (v: Value) => {
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
};

/** A cell of text people typed, guarded and quoted. */
export const csvCell = (v: Value): string => csvValue(typed(v));

const iso = (t: number | null) => (t === null ? "" : new Date(t).toISOString());

/** The prototype's evaluations export: one line per invitation, the latest submitted attempt's results. */
export function evaluationsCsv(project: EvaluationsView["project"], rows: EvaluationRow[]): string {
  const head = [
    "Candidate",
    "Email",
    "Status",
    "Score",
    "Max",
    "Percent",
    "Result",
    "Decision",
    "Notes",
    "Time spent",
    "Extra time",
    "Auto-submitted",
    "Left page",
    "Time away",
    "Started",
    "Submitted",
    ...project.sectionIds.map((id) => `Section ${id}`),
  ];
  const lines = rows.map((r) => {
    const g = r.score;
    const act = r.activity;
    return [
      typed(r.candidate.name),
      typed(r.candidate.email),
      r.status.replace("_", " "),
      g?.total ?? "",
      g?.max ?? "",
      g ? percent(g.total, g.max) : "",
      g?.result ? RESULT_LABEL[g.result] : "",
      g && r.review ? DECISION_LABEL[r.review.decision] : "",
      g && r.review ? typed(r.review.note) : "",
      r.timeSpentMs === null ? "" : dur(r.timeSpentMs),
      r.timeFactor > 1 ? extraTime(r.timeFactor) : "",
      g ? (r.autoSubmitted ? "yes" : "no") : "",
      act ? act.leaves : "",
      act ? dur(act.awayMs) : "",
      iso(r.startedAt),
      iso(r.submittedAt),
      ...project.sectionIds.map((id) => r.sections.find((s) => s.id === id)?.points ?? ""),
    ];
  });
  return [head, ...lines].map((cells) => cells.map(csvValue).join(",")).join("\n");
}

/** Today's local date as YYYY-MM-DD, for file names. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Saves `csv` as `filename`, with a BOM so spreadsheets read it as UTF-8. */
export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Saves the export as `{project}-evaluations-{YYYY-MM-DD}.csv`. */
export function downloadEvaluationsCsv(view: EvaluationsView): void {
  downloadCsv(evaluationsCsv(view.project, view.rows), `${slug(view.project.name) || "project"}-evaluations-${today()}.csv`);
}
