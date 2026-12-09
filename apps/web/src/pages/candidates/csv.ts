import type { ImportRow } from "../../api";

export const MAX_ROWS = 500;

/** Rows with the file line each one starts on. Blank rows are dropped. */
function scan(input: string): { rows: string[][]; lines: number[] } {
  const t = input.replace(/^﻿/, "");
  const first = t.split("\n")[0] ?? "";
  const d = (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length ? ";" : ",";
  const all: { cells: string[]; line: number }[] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let line = 1;
  let rowLine = 1;
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (c === "\n") line++;
    if (quoted) {
      if (c === '"') {
        if (t[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === d) {
      row.push(field);
      field = "";
    } else if (c === "\n") {
      row.push(field);
      all.push({ cells: row, line: rowLine });
      row = [];
      field = "";
      rowLine = line;
    } else if (c !== "\r") field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    all.push({ cells: row, line: rowLine });
  }
  const kept = all.filter((r) => r.cells.some((x) => x.trim()));
  return { rows: kept.map((r) => r.cells), lines: kept.map((r) => r.line) };
}

export const parseCsv = (text: string): string[][] => scan(text).rows;

const NAMES = ["name", "full name", "candidate"];
const EMAILS = ["email", "e-mail"];
const PROJECTS = ["projects", "project"];
const EXTRA = ["extra time", "extra", "extratime"];

export function csvRows(text: string): { rows: ImportRow[] } | { error: string } {
  const { rows, lines } = scan(text);
  if (!rows.length) return { error: "The file is empty." };
  const head = rows[0]!.map((x) => x.trim().toLowerCase());
  const col = (names: string[]) => head.findIndex((x) => names.includes(x));
  let ci = { name: col(NAMES), email: col(EMAILS), projects: col(PROJECTS), extra: col(EXTRA) };
  let from = 1;
  if (ci.name < 0) {
    ci = { name: 0, email: 1, projects: 2, extra: 3 };
    from = 0;
  }
  const body = rows.slice(from);
  if (!body.length) return { error: "The file is empty." };
  if (body.length > MAX_ROWS) return { error: "The file has more than 500 candidates. Split it into smaller files." };
  return {
    rows: body.map((r, i) => {
      const get = (k: number) => (k >= 0 ? (r[k] ?? "").trim() : "");
      return {
        line: lines[i + from]!,
        name: get(ci.name),
        email: get(ci.email),
        projects: get(ci.projects)
          .split(/[|;]/)
          .map((x) => x.trim())
          .filter(Boolean),
        extraTime: get(ci.extra),
      };
    }),
  };
}
