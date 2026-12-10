import type { CandidateView } from "../../api";
import { csvCell, csvValue, downloadCsv, today } from "../evaluations/csv";
import { candidateStatus } from "./status";

/** One line per candidate. Names, emails and project names are guarded against formulas. */
export function candidatesCsv(rows: CandidateView[]): string {
  const lines = rows.map((c) =>
    [
      csvCell(c.name),
      csvCell(c.email),
      csvValue(candidateStatus(c).label),
      csvCell(c.invitations.map((i) => i.projectName).join("; ")),
      csvValue(c.extraTime ? `+${c.extraTime}%` : ""),
    ].join(","),
  );
  return ["Name,Email,Status,Projects,Extra time", ...lines].join("\n");
}

/** Saves the candidates as `candidates-{YYYY-MM-DD}.csv`. */
export const downloadCandidatesCsv = (rows: CandidateView[]) => downloadCsv(candidatesCsv(rows), `candidates-${today()}.csv`);
