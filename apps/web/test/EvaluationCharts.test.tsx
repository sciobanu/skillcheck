import { gradeAttempt, type AssessmentFile } from "@skillcheck/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { EvaluationDetail, ReviewView, Workspace } from "../src/api";
import { downloadEvaluationPdf, loadLogo } from "../src/pages/evaluations/pdf";

vi.mock("../src/pages/evaluations/pdf", () => ({ downloadEvaluationPdf: vi.fn(), loadLogo: vi.fn() }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(downloadEvaluationPdf).mockReset();
  vi.mocked(loadLogo).mockReset();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname + l.search}</span>;
}

const start = Date.UTC(2026, 11, 9, 9, 0);

const drawn: AssessmentFile = {
  title: "Java basics",
  description: "Short screening.",
  totalTimeMinutes: 8,
  sections: [
    {
      id: "A",
      title: "Reading",
      timeLimitMinutes: 3,
      questions: [
        {
          id: "A1",
          title: "What does this print?",
          type: "RADIO",
          options: ["1", "2"],
          correctAnswers: ["1"],
          points: 2,
          answerExplanation: "Because x is true.",
        },
      ],
    },
    {
      id: "B",
      title: "Design",
      questions: [{ id: "B1", title: "Pick one", type: "RADIO", options: ["x", "y"], correctAnswers: ["y"], points: 2 }],
    },
  ],
  hrOnly: { provisionalMinimumTotal: 3, limitations: "Sample thresholds only." },
} as AssessmentFile;
const answers = { A1: ["1"], B1: ["x"] };

const detail = (over: Partial<EvaluationDetail> = {}): EvaluationDetail => ({
  attemptId: "att1",
  invitationId: "inv1",
  project: { id: "p1", name: "Backend round", status: "active" },
  candidate: { id: "c1", name: "Ana Pop", email: "ana@example.test", extraTime: 25 },
  status: "submitted",
  drawn,
  answers,
  flags: ["B1"],
  qtimes: { A1: 75_000 },
  events: [
    { t: start + 60_000, k: "leave", s: 0 },
    { t: start + 90_000, k: "return", s: 0 },
    { t: start + 200_000, k: "paste", s: 1 },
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
  grade: gradeAttempt(drawn, answers),
  review: null,
  previous: [],
  canRetake: false,
  ...over,
});

type Call = { method: string; url: string; body: unknown };

function setup(
  d: EvaluationDetail,
  routes: Record<string, (body: unknown) => Response> = {},
  workspace: Partial<Workspace> = {},
) {
  const calls: Call[] = [];
  let current = d;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", role: "owner", dpaAccepted: true, ...workspace }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (url === "/api/evaluations/att1" && method === "GET") return json(current);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const route = routes[`${method} ${url}`];
      if (!route) return json({ error: "unexpected " + method + " " + url }, 500);
      const res = route(body);
      if (url.endsWith("/retake")) current = { ...current, canRetake: false };
      return res;
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/evaluations/att1"]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}


const withMinimum = { ...drawn, hrOnly: { ...drawn.hrOnly, minimumSectionPoints: { B: 1 } } } as AssessmentFile;

it("points bars use section points and max", async () => {
  setup(detail());
  const fig = await screen.findByRole("figure", { name: /^Points by section/ });
  expect(within(fig).getByText("Points by section")).toBeVisible();
  const a = within(fig).getByTitle("A · Reading: 2 of 2 points");
  expect(a.querySelector<HTMLElement>(".ch-fill")!.style.width).toBe("100%");
  expect(within(fig).getByTitle("B · Design: 0 of 2 points")).toBeVisible();
});

it("minimum marker comes from hrOnly.minimumSectionPoints and a below-minimum icon shows", async () => {
  setup(detail({ drawn: withMinimum, grade: gradeAttempt(withMinimum, answers) }));
  const fig = await screen.findByRole("figure", { name: /^Points by section/ });
  const b = within(fig).getByTitle("B · Design: 0 of 2 points, minimum 1");
  expect(within(b).getByText("min 1")).toBeVisible();
  expect(within(b).getByLabelText("Below the minimum")).toBeVisible();
  const a = within(fig).getByTitle("A · Reading: 2 of 2 points");
  expect(within(a).queryByText(/^min /)).toBeNull();
  expect(within(a).queryByLabelText("Below the minimum")).toBeNull();
});

it("a minimum in the right half of the track has its label left of the line, clear of the points", async () => {
  const high = { ...drawn, hrOnly: { ...drawn.hrOnly, minimumSectionPoints: { A: 1, B: 2 } } } as AssessmentFile;
  setup(detail({ drawn: high, grade: gradeAttempt(high, answers) }));
  const fig = await screen.findByRole("figure", { name: /^Points by section/ });
  const atEnd = within(within(fig).getByTitle(/^B · Design: .*minimum 2$/)).getByText("min 2");
  expect(atEnd.style.right).toBe("calc(0% + 6px)");
  expect(atEnd.style.left).toBe("");
  const atHalf = within(within(fig).getByTitle(/^A · Reading: .*minimum 1$/)).getByText("min 1");
  expect(atHalf.style.left).toBe("calc(50% + 6px)");
});

it("time bars use sectionTimes against the section limit scaled by timeFactor", async () => {
  setup(detail({ clock: { ...detail().clock, sectionTimes: { A: 112_500, B: 135_000 } } }));
  const fig = await screen.findByRole("figure", { name: /^Time used of the limit/ });
  const a = within(fig).getByTitle("A: 1:53 used of 3:45, time ran out");
  expect(a.querySelector<HTMLElement>(".ch-fill")!.style.width).toBe("50%");
  expect(within(a).getByText("time out")).toBeVisible();
  const b = within(fig).getByTitle("B: 2:15 used, no time limit");
  expect(within(b).queryByText("time out")).toBeNull();
});

it("timeline orders sections and marks leave/return pairs", async () => {
  setup(detail());
  const fig = await screen.findByRole("figure", { name: /^Timeline of the 6:00 attempt/ });
  expect(fig).toHaveAccessibleName(/section A from 0:00 to 3:45, section B from 3:45 to 6:00; away from the page 1:00 to 1:30/);
  const segs = [...fig.querySelectorAll<HTMLElement>(".tl-seg")];
  expect(segs.map((s) => s.title)).toEqual(["Section A · Reading · 0:00–3:45", "Section B · Design · 3:45–6:00"]);
  expect(segs.map((s) => s.textContent)).toEqual(["A", "B"]);
  expect(segs[0]!.style.left).toBe("0%");
  const away = within(fig).getByTitle("Away 1:00–1:30 (0:30)");
  expect(parseFloat(away.style.left)).toBeCloseTo(16.667, 2);
  expect(within(fig).getByText("away 0:30")).toBeVisible();
  expect(within(fig).getByText("Section in progress")).toBeVisible();
  expect(within(fig).getByText("Away from the page")).toBeVisible();
  expect(within(fig).getAllByTitle(/^Away /)).toHaveLength(1);
  // Only the keys for what happened.
  expect(within(fig).queryByText("Page closed")).toBeNull();
  // The sample attempt pasted once.
  expect(within(fig).getByText("Copied or pasted text")).toBeVisible();
  expect(within(within(fig).getByRole("list", { name: "Sections" })).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "AReading",
    "BDesign",
  ]);
});

it("timeline shows the page closed until it was opened again, and copy and paste marks", async () => {
  setup(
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
  const fig = await screen.findByRole("figure", { name: /^Timeline/ });
  expect(fig).toHaveAccessibleName(/page closed 1:00 to 2:30; copied text at 0:30, pasted text at 3:20/);
  const closed = within(fig).getByTitle("Page closed 1:00–2:30 (1:30)");
  expect(closed).toHaveClass("tl-closed");
  expect(within(fig).getByText("closed 1:30")).toBeVisible();
  // The leave just before the close is part of it.
  expect(within(fig).queryAllByTitle(/^Away /)).toHaveLength(0);
  expect(within(fig).getByTitle("Copied text at 0:30")).toBeVisible();
  expect(within(fig).getByTitle("Pasted text at 3:20")).toBeVisible();
  expect(within(fig).getByText("copy")).toBeVisible();
  expect(within(fig).getByText("paste")).toBeVisible();
  expect(within(fig).getByText("Page closed")).toBeVisible();
  expect(within(fig).getByText("Copied or pasted text")).toBeVisible();
  expect(within(fig).queryByText("Away from the page")).toBeNull();
});

it("an open leave at submit runs to the end", async () => {
  setup(detail({ events: [{ t: start + 300_000, k: "leave", s: 1 }, { t: start + 310_000, k: "copy", s: 1 }] }));
  const fig = await screen.findByRole("figure", { name: /^Timeline/ });
  expect(within(fig).getByTitle("Away 5:00–6:00 (1:00)")).toBeVisible();
  expect(within(fig).getByText("away 1:00")).toBeVisible();
});

it("charts are hidden while the attempt is in progress (no grade)", async () => {
  setup(detail({ grade: null, status: "in_progress" }));
  expect(await screen.findByText("This attempt is still in progress.")).toBeVisible();
  expect(screen.queryByRole("figure")).toBeNull();
});

it("the axis spans submittedAt minus startedAt when that is larger than the section sum", async () => {
  setup(detail({ clock: { ...detail().clock, sectionTimes: { A: 120_000, B: 60_000 } } }));
  const fig = await screen.findByRole("figure", { name: /^Timeline of the 6:00 attempt/ });
  const segs = [...fig.querySelectorAll<HTMLElement>(".tl-seg")];
  expect(parseFloat(segs[0]!.style.width)).toBeCloseTo(33.33, 1);
  expect(parseFloat(segs[1]!.style.left)).toBeCloseTo(33.33, 1);
  expect(within(fig).getByText("5:00")).toBeVisible();
});
