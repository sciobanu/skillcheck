import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { gradeAttempt, type AssessmentFile } from "@skillcheck/engine";
import * as jspdf from "jspdf";
import { expect, it } from "vitest";
import type { EvaluationDetail } from "../src/api";
import { buildEvaluationPdf, figureText, type PdfBrand } from "../src/pages/evaluations/pdf";

const start = Date.UTC(2026, 11, 9, 9, 0);

const drawn = (questions = 1): AssessmentFile =>
  ({
    title: "Java basics",
    description: "Short screening.",
    totalTimeMinutes: 8,
    sections: [
      {
        id: "A",
        title: "Reading",
        timeLimitMinutes: 3,
        questions: Array.from({ length: questions }, (_, i) => ({
          id: `A${i + 1}`,
          title: "What does this print?",
          type: "RADIO",
          code: "int x = 1;\nSystem.out.println(x);",
          options: ["1", "2"],
          correctAnswers: ["1"],
          points: 2,
          answerExplanation: "Because x is 1.",
        })),
      },
      {
        id: "B",
        title: "Design",
        questions: [{ id: "B1", title: "Pick one", type: "RADIO", options: ["x", "y"], correctAnswers: ["y"], points: 2 }],
      },
    ],
    hrOnly: { provisionalMinimumTotal: 3, limitations: "Sample thresholds only." },
  }) as AssessmentFile;

const detail = (over: Partial<EvaluationDetail> = {}, questions = 1): EvaluationDetail => {
  const file = drawn(questions);
  const answers = { A1: ["1"], B1: ["x"] };
  return {
    attemptId: "att1",
    invitationId: "inv1",
    project: { id: "p1", name: "Backend round", status: "active" },
    candidate: { id: "c1", name: "Ana Pop", email: "ana@example.test", extraTime: 25 },
    status: "submitted",
    drawn: file,
    answers,
    flags: ["B1"],
    qtimes: { A1: 75_000 },
    events: [
      { t: start + 60_000, k: "leave", s: 0 },
      { t: start + 90_000, k: "return", s: 0 },
    ],
    fields: [{ title: "City", value: "Cluj" }],
    clock: {
      startedAt: start,
      submittedAt: start + 6 * 60_000,
      autoSubmitted: true,
      timeFactor: 1.25,
      sectionTimes: { A: 225_000, B: 135_000 },
      timedOut: ["A"],
    },
    grade: gradeAttempt(file, answers),
    review: { decision: "hold", note: "Ask about B", decidedBy: "Ada Owner", decidedAt: start + 3_600_000 },
    previous: [],
    canRetake: false,
    ...over,
  };
};

const brand: PdfBrand = { name: "Acme", color: "#0b57d0", logo: null };
const now = start + 7_200_000;

/** The uncompressed PDF source, where every text run shows as `(text) Tj`. */
const source = (d: EvaluationDetail, b = brand, fonts: [string, string, string] | null = null) =>
  buildEvaluationPdf(jspdf, d, b, fonts, now).output();

it("the pdf has the header, tiles, sections and answers", () => {
  const pdf = source(detail());
  for (const s of [
    "(Candidate evaluation \xb7 Acme)",
    "(Ana Pop)",
    "(Java basics)",
    "(Project: Backend round)",
    "(Score)",
    "(2 / 4)",
    "(50%)",
    "(Time spent)",
    "(6:00)",
    // A tile keeps the first line.
    "(limit 10:00 \\(+25%\\), time ran)",
    "(Result)",
    "(Below thresholds)",
    "(Provisional)",
    "(Decision)",
    "(Hold)",
    "(City)",
    "(Cluj)",
    "(Submitted)",
    "(Activity during the assessment)",
    "(The candidate left the page 1 time \\(0:30 away\\).)",
    "(Reviewer notes)",
    "(Ask about B)",
    "(Thresholds)",
    "(FAIL)",
    "(Total 2 points, minimum 3)",
    "(Sample thresholds only.)",
    "(Sections)",
    "(A - Reading)",
    "(1 of 1)",
    "(3:45 *)",
    "(* the section time ran out)",
    "(Answers)",
    "(2 / 2 pts)",
    "(Correct)",
    "(Incorrect)",
    "(flagged)",
    "(time on question 1:15)",
    "(What does this print?)",
    "(System.out.println\\(x\\);)",
    "(Answer: 1)",
    "(Answer: x)",
    "(Correct: y)",
    "(Because x is 1.)",
  ]) {
    expect(pdf).toContain(s);
  }
});

it("code with line breaks written as \\n shows them as line breaks", () => {
  const d = detail();
  d.drawn.sections[0]!.questions[0]!.code = "Trip    Pickup\\nT101    09:00";
  const pdf = source(d);
  expect(pdf).toContain("(Trip    Pickup)");
  expect(pdf).toContain("(T101    09:00)");
  expect(pdf).not.toContain("Pickup\\\\n");
});

it("every page has the page count footer", () => {
  const doc = buildEvaluationPdf(jspdf, detail({}, 40), brand, null, now);
  const n = doc.getNumberOfPages();
  expect(n).toBeGreaterThan(1);
  const pdf = doc.output();
  for (let i = 1; i <= n; i++) expect(pdf).toContain(`(Page ${i} of ${n})`);
  expect(pdf.split("(Ana Pop - Java basics)").length - 1).toBe(n);
  expect(pdf.split("Provisional result: review the answers before deciding.)").length - 1).toBe(n);
  expect(pdf).toMatch(/\(Generated .+\. Provisional result: review the answers before deciding\.\)/);
});

it("without fonts, non-Latin text is replaced instead of failing", () => {
  const pdf = source(detail({ candidate: { id: "c1", name: "Ștefan 李 – “Ana”…", email: "s@example.test", extraTime: 0 } }));
  expect(pdf).toContain("(?tefan ? - \"Ana\"...)");
});

it("with the Noto fonts the pdf embeds them", () => {
  const font = (n: string) => readFileSync(resolve(import.meta.dirname, "../../../fonts", n)).toString("base64");
  const fonts: [string, string, string] = [font("NotoSans-Regular.ttf"), font("NotoSans-Bold.ttf"), font("NotoSansMono-Regular.ttf")];
  const pdf = source(detail({ candidate: { id: "c1", name: "Ștefan Pop", email: "s@example.test", extraTime: 0 } }), brand, fonts);
  expect(pdf).toContain("/FontFile2");
  expect(pdf).not.toContain("(?tefan Pop)");
});

it("the logo is drawn when the brand has one", () => {
  // A 1x1 PNG.
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  expect(source(detail())).not.toContain("/Subtype /Image");
  expect(source(detail(), { ...brand, logo: { dataUrl: png, width: 1, height: 1 } })).toContain("/Subtype /Image");
});

it("the pdf has the points, time and timeline charts", () => {
  const base = detail();
  const pdf = source(
    detail({
      drawn: { ...base.drawn, hrOnly: { ...base.drawn.hrOnly, minimumSectionPoints: { A: 1, B: 2 } } },
      events: [
        { t: start + 60_000, k: "leave", s: 0 },
        { t: start + 90_000, k: "return", s: 0 },
        { t: start + 240_000, k: "leave", s: 1 },
        { t: start + 320_000, k: "return", s: 1 },
      ],
    }),
  );
  for (const s of [
    "(Charts)",
    "(Points by section)",
    "(min 1)",
    "(min 2)",
    "(below minimum)",
    "(/ 2)",
    "(Time used of the limit)",
    "(of 3:45)",
    "(time out)",
    "(2:15)",
    "(Activity during the assessment)",
    "(away 0:30)",
    "(away 1:20)",
    "(0:00)",
    "(5:00)",
    "(Section in progress)",
    "(Away from the page)",
  ]) {
    expect(pdf).toContain(s);
  }
  expect(pdf.indexOf("(Charts)")).toBeGreaterThan(pdf.indexOf("(Thresholds)"));
  expect(pdf.indexOf("(Charts)")).toBeLessThan(pdf.indexOf("(Sections)"));
  // Letters on the bar, names under it, and the timeline in fixed green whatever the brand (#0b57d0 here).
  expect(pdf).toContain("(Reading)");
  expect(pdf).toContain("(1:30) Tj");
  expect(pdf).toContain("0.51 0.79 0.58 rg");
  expect(pdf.indexOf("(Activity during the assessment)")).toBeGreaterThan(pdf.indexOf("(Charts)"));
  expect(pdf.indexOf("(Activity during the assessment)")).toBeLessThan(pdf.indexOf("(Sections)"));
});

it("the pdf lists the page closed, copy and paste like the evaluation page", () => {
  const pdf = source(
    detail({
      events: [
        { t: start + 30_000, k: "copy", s: 0 },
        { t: start + 60_000, k: "leave", s: 0 },
        { t: start + 60_300, k: "close", s: 0 },
        { t: start + 150_000, k: "reopen", s: 0 },
        { t: start + 200_000, k: "paste", s: 0 },
      ],
    }),
  );
  for (const s of [
    "(The candidate closed the page 1 time \\(1:30 until it was opened again\\), copied 1 time, pasted 1 time.)",
    "(closed 1:30)",
    "(copy)",
    "(paste)",
    "(Page closed)",
    "(Copied or pasted text)",
    "(Closed or reloaded the page)",
    "(Opened the test again)",
    "( after 1:30 \xb7 section A)",
    "(Copied text)",
  ]) {
    expect(pdf).toContain(s);
  }
  expect(pdf).not.toContain("(Away from the page)");
  expect(pdf).not.toContain("(Left the page)");
});

it("the timeline is left out when the attempt used no time", () => {
  const base = detail();
  const pdf = source(detail({ events: [], clock: { ...base.clock, submittedAt: start, sectionTimes: {}, timedOut: [] } }));
  expect(pdf).toContain("(Points by section)");
  expect(pdf).toContain("(Time used of the limit)");
  expect(pdf).not.toContain("(Section in progress)");
  expect(pdf).toContain("(The candidate stayed on the page the whole time.)");
});

it("prints a figure as text: the drawing's description, or the chart's numbers", () => {
  expect(figureText({ type: "svg", svg: '<svg viewBox="0 0 1 1"></svg>', alt: "A map with three stops." })).toBe(
    "Figure: A map with three stops.",
  );
  expect(
    figureText({
      type: "chart",
      chart: "bar",
      title: "Trips per day",
      unit: "trips",
      labels: ["Mon", "Tue"],
      series: [
        { name: "Booked", values: [42, 38] },
        { name: "Completed", values: [40, 37] },
      ],
    }),
  ).toBe("Chart: Trips per day. Booked: Mon 42 trips, Tue 38 trips. Completed: Mon 40 trips, Tue 37 trips.");
});

it("puts a drawing in the report as a picture, with its description under it", () => {
  const d = detail();
  d.drawn.sections[0]!.questions[0]!.figure = { type: "svg", svg: '<svg viewBox="0 0 400 200"></svg>', alt: "A map with three stops." };
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
  const withPic = buildEvaluationPdf(jspdf, d, brand, null, now, new Map([["A1", { dataUrl: png, width: 1200, height: 600 }]])).output();
  expect(withPic).toContain("/Subtype /Image");
  expect(withPic).toContain("(Figure: A map with three stops.)");
  // Without the picture (it could not be drawn) the description still shows.
  const without = source(d);
  expect(without).not.toContain("/Subtype /Image");
  expect(without).toContain("(Figure: A map with three stops.)");
});

it("the pdf marks a screen capture key as capture, in the summary, on the timeline and in the list", () => {
  const pdf = source(detail({ events: [{ t: start + 45_000, k: "capture", s: 0 }] }));
  for (const s of [
    "(The candidate pressed a screen capture key 1 time.)",
    "(capture)",
    "(Copy, paste or screen capture)",
    "(Screen capture key)",
  ])
    expect(pdf).toContain(s);
});

it("the pdf marks selected text as select, in the summary, on the timeline and in the list", () => {
  const pdf = source(detail({ events: [{ t: start + 30_000, k: "select", s: 0 }, { t: start + 45_000, k: "capture", s: 0 }] }));
  for (const s of [
    "selected text 1 time",
    "(select)",
    "(Copy, paste, select or screen capture)",
    "(Selected text)",
  ])
    expect(pdf).toContain(s);
});

it("a picture the PDF can't take is left out, and the report is still made with its description", () => {
  const d = detail();
  d.drawn.sections[0]!.questions[0]!.figure = { type: "svg", svg: '<svg viewBox="0 0 1 100000"></svg>', alt: "A very tall drawing." };
  const pdf = buildEvaluationPdf(jspdf, d, brand, null, now, new Map([["A1", { dataUrl: "data:,", width: 1200, height: 0 }]])).output();
  expect(pdf).not.toContain("/Subtype /Image");
  expect(pdf).toContain("(Figure: A very tall drawing.)");
});
