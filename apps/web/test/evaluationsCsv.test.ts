import { expect, it } from "vitest";
import { csvCell, evaluationsCsv } from "../src/pages/evaluations/csv";
import { submitted, view } from "./evaluationsFixtures";

it("writes the prototype's columns and one section column per section", () => {
  const v = view();
  const lines = evaluationsCsv(v.project, v.rows).split("\n");
  expect(lines[0]).toBe(
    "Candidate,Email,Status,Score,Max,Percent,Result,Decision,Notes,Time spent,Extra time,Auto-submitted,Left page,Time away,Started,Submitted,Section A,Section B",
  );
  expect(lines[1]).toBe(
    "Ana Pop,ana@example.test,submitted,8,10,80,Meets thresholds,Advance,Strong,6:00,,no,2,0:45,2026-12-09T09:00:00.000Z,2026-12-09T09:06:00.000Z,4,4",
  );
  expect(lines[2]).toBe(
    "Bogdan Ionescu,bogdan@example.test,submitted,4,10,40,Below thresholds,,,10:00,+25%,yes,0,0:00,2026-12-09T10:00:00.000Z,2026-12-09T10:06:00.000Z,4,0",
  );
  expect(lines[3]).toBe("Carla Dinu,carla@example.test,in progress,,,,,,,,,,,,,,,");
  expect(lines[4]).toBe("Dan Radu,dan@example.test,not started,,,,,,,,,,,,,,,");
  expect(lines).toHaveLength(5);
});

it("text people typed is guarded against formulas, the app's own values are not", () => {
  const v = view();
  const r = submitted({
    invitationId: "i9",
    name: '=HYPERLINK("https://example.test","x")',
    email: "@evil@example.test",
    total: 4,
    startH: 10,
    timeFactor: 1.25,
    review: { decision: "reject", note: "-1 for style", decidedBy: "Ada Owner", decidedAt: 0 },
  });
  const line = evaluationsCsv(v.project, [r]).split("\n")[1]!;
  expect(line).toBe(
    `"'=HYPERLINK(""https://example.test"",""x"")",'@evil@example.test,submitted,4,10,40,Below thresholds,Reject,'-1 for style,6:00,+25%,no,0,0:00,2026-12-09T10:00:00.000Z,2026-12-09T10:06:00.000Z,4,0`,
  );
});

it("csv cells that start like a formula are neutralized", () => {
  expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
  expect(csvCell("+1")).toBe("'+1");
  expect(csvCell("-2")).toBe("'-2");
  expect(csvCell("@x")).toBe("'@x");
  expect(csvCell("\tx")).toBe("'\tx");
  expect(csvCell("\rx")).toBe("'\rx");
  expect(csvCell("a=b")).toBe("a=b");
  expect(csvCell(5)).toBe("5");
});

it("quotes commas, quotes and new lines", () => {
  expect(csvCell("a,b")).toBe('"a,b"');
  expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  expect(csvCell("one\ntwo")).toBe('"one\ntwo"');
  expect(csvCell("a;b")).toBe('"a;b"');
  expect(csvCell("=a,b")).toBe(`"'=a,b"`);
  expect(csvCell(null)).toBe("");
});
