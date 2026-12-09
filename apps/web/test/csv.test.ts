import { expect, it } from "vitest";
import { csvRows, parseCsv } from "../src/pages/candidates/csv";

const plain = 'name,email,projects,extra time\nAna Popescu,ana@example.test,Backend|Sales,25\n"Ionescu, Bob",bob@example.test,,\n';
const expected = [
  { line: 2, name: "Ana Popescu", email: "ana@example.test", projects: ["Backend", "Sales"], extraTime: "25" },
  { line: 3, name: "Ionescu, Bob", email: "bob@example.test", projects: [], extraTime: "" },
];

it("parses a plain CSV", () => {
  expect(parseCsv(plain)).toEqual([
    ["name", "email", "projects", "extra time"],
    ["Ana Popescu", "ana@example.test", "Backend|Sales", "25"],
    ["Ionescu, Bob", "bob@example.test", "", ""],
  ]);
  expect(csvRows(plain)).toEqual({ rows: expected });
});

it("parses Excel-style CSV", () => {
  const excel = "﻿" + plain.replace(/,/g, ";").replace('"Ionescu; Bob"', '"Ionescu, Bob"').replace(/\n/g, "\r\n");
  expect(parseCsv(excel)).toEqual(parseCsv(plain));
  expect(csvRows(excel)).toEqual({ rows: expected });
});

it("maps headers in any case and order", () => {
  const text = "E-Mail,CANDIDATE,Extra,Project\nana@example.test,Ana,50,Backend;Sales\n";
  expect(csvRows(text)).toEqual({
    rows: [{ line: 2, name: "Ana", email: "ana@example.test", projects: ["Backend", "Sales"], extraTime: "50" }],
  });
});

it("uses column order when there is no header", () => {
  const text = "Ana,ana@example.test,Backend,100\n\nBob,bob@example.test\n";
  expect(csvRows(text)).toEqual({
    rows: [
      { line: 1, name: "Ana", email: "ana@example.test", projects: ["Backend"], extraTime: "100" },
      { line: 3, name: "Bob", email: "bob@example.test", projects: [], extraTime: "" },
    ],
  });
});

it("reports an empty file", () => {
  expect(csvRows("")).toEqual({ error: "The file is empty." });
  expect(csvRows("\n \n")).toEqual({ error: "The file is empty." });
});

it("refuses more than 500 rows", () => {
  const rows = (n: number) => "name,email\n" + Array.from({ length: n }, (_, i) => `N${i},n${i}@example.test`).join("\n");
  expect(csvRows(rows(501))).toEqual({ error: "The file has more than 500 candidates. Split it into smaller files." });
  expect("rows" in csvRows(rows(500))).toBe(true);
});
