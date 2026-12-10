import type { EvaluationRow, EvaluationsView } from "../../api";
import { dur } from "../take/format";
import { slug } from "../projects/download";
import { DECISION_LABEL, RESULT_LABEL, extraTime, percent } from "./labels";

/** Quotes a cell holding `"`, `,`, `;` or a new line; a leading `=`, `+`, `-`, `@`, tab or CR gets a `'` so spreadsheets don't run it. */
export function csvCell(v: string | number | null | undefined): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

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
      r.candidate.name,
      r.candidate.email,
      r.status.replace("_", " "),
      g?.total ?? "",
      g?.max ?? "",
      g ? percent(g.total, g.max) : "",
      g?.result ? RESULT_LABEL[g.result] : "",
      g && r.review ? DECISION_LABEL[r.review.decision] : "",
      g && r.review ? r.review.note : "",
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
  return [head, ...lines].map((cells) => cells.map(csvCell).join(",")).join("\n");
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Saves the export as `{project}-evaluations-{YYYY-MM-DD}.csv`, with a BOM so spreadsheets read it as UTF-8. */
export function downloadEvaluationsCsv(view: EvaluationsView): void {
  const csv = "﻿" + evaluationsCsv(view.project, view.rows);
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${slug(view.project.name) || "project"}-evaluations-${today()}.csv`;
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
