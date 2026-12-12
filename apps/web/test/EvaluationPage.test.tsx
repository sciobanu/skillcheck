import { gradeAttempt, type AssessmentFile } from "@skillcheck/engine";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { EvaluationDetail, ReviewView, Workspace } from "../src/api";
import { downloadEvaluationPdf, loadLogo, loadJsPdf } from "../src/pages/evaluations/pdf";

const JSPDF = {} as typeof import("jspdf");
vi.mock("../src/pages/evaluations/pdf", () => ({ downloadEvaluationPdf: vi.fn(), loadLogo: vi.fn(), loadJsPdf: vi.fn() }));

beforeEach(() => {
  vi.mocked(loadJsPdf).mockResolvedValue(JSPDF);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(downloadEvaluationPdf).mockReset();
  vi.mocked(loadLogo).mockReset();
  vi.mocked(loadJsPdf).mockReset();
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

/** An element's text (icons are SVGs and add none). */
const text = (el: Element) => el.textContent ?? "";
const tile = (label: string) => text(screen.getByText(label, { selector: ".stat small" }).closest(".stat")!);

it("shows score, time, result, sections and answers with the key", async () => {
  setup(detail({ previous: [{ attemptId: "att0", startedAt: start - 86_400_000, submittedAt: start - 86_000_000, score: { total: 1, max: 4, result: "fail" } }] }));
  expect(await screen.findByRole("heading", { level: 1, name: "Ana Pop" })).toBeVisible();
  expect(screen.getByText("Java basics")).toBeVisible();
  expect(screen.getByRole("link", { name: "Backend round" })).toHaveAttribute("href", "/app/projects/p1?tab=evaluations");
  expect(screen.getByRole("button", { name: "Download PDF" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Allow retake" })).toBeNull();

  expect(tile("Score")).toBe("Score2/ 450%");
  expect(tile("Time spent")).toBe("Time spent6:00limit 10:00 (+25% extra time) · submitted when time ran out");
  expect(tile("Result")).toBe("ResultBelow thresholdsProvisional. Review the answers before deciding.");
  expect(tile("Submitted")).toMatch(/^Submitted.+started .+$/);

  expect(screen.getByText("City")).toBeVisible();
  expect(screen.getByText("Cluj")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Thresholds" })).toBeVisible();
  expect(screen.getByText("Total 2 points, minimum 3")).toBeVisible();
  expect(screen.getByText("Sample thresholds only.")).toBeVisible();

  const sections = screen.getByRole("table");
  const [, a, b] = within(sections).getAllByRole("row") as [HTMLElement, HTMLElement, HTMLElement];
  expect(within(a).getAllByRole("cell").map((c) => c.textContent)).toEqual(["A · Reading", "2 / 2", "1 of 1", "3:45 time out", "3:45"]);
  expect(within(b).getAllByRole("cell").map((c) => c.textContent)).toEqual(["B · Design", "0 / 2", "0 of 1", "2:15", "—"]);

  const answersA = screen.getByText("A · Reading", { selector: "summary *" }).closest("details")!;
  expect(within(answersA).getByText("Correct", { selector: ".vh" })).toBeInTheDocument();
  expect(within(answersA).getByText("time on question 1:15")).toBeInTheDocument();
  expect(answersA).toHaveTextContent("Because x is true.");
  const answersB = screen.getByText("B · Design", { selector: "summary *" }).closest("details")!;
  expect(within(answersB).getByText("Incorrect", { selector: ".vh" })).toBeInTheDocument();
  expect(text(answersB)).toContain("Flagged");
  expect(answersB).toHaveTextContent("Answer x");
  expect(answersB).toHaveTextContent("Correct y");

  expect(screen.getByRole("heading", { name: "Previous attempts" })).toBeVisible();
  expect(screen.getByRole("link", { name: /1 \/ 4/ })).toHaveAttribute("href", "/app/evaluations/att0");
});

it("saving a decision sends it and shows who saved it", async () => {
  const user = userEvent.setup();
  const saved: ReviewView = { decision: "hold", note: "Ask about B", decidedBy: "Ada Owner", decidedAt: start + 3_600_000 };
  const calls = setup(detail(), { "PUT /api/evaluations/att1/review": () => json(saved) });
  expect(await screen.findByText("Not decided yet.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Clear decision" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Save decision" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Choose Advance, Hold or Reject first.");
  expect(calls).toEqual([]);

  await user.click(screen.getByRole("radio", { name: "Hold" }));
  await user.type(screen.getByRole("textbox", { name: "Notes for the hiring team" }), "  Ask about B ");
  await user.click(screen.getByRole("button", { name: "Save decision" }));
  expect(calls).toEqual([{ method: "PUT", url: "/api/evaluations/att1/review", body: { decision: "hold", note: "Ask about B" } }]);
  expect(await screen.findByText(/^Last saved .+ by Ada Owner\.$/)).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Decision saved");
  expect(screen.getByRole("button", { name: "Clear decision" })).toBeVisible();
});

it("clear decision removes it", async () => {
  const user = userEvent.setup();
  const review: ReviewView = { decision: "reject", note: "Weak on B", decidedBy: "Ada Owner", decidedAt: start + 3_600_000 };
  const calls = setup(detail({ review }), {
    "DELETE /api/evaluations/att1/review": () => new Response(null, { status: 204 }),
  });
  expect(await screen.findByRole("radio", { name: "Reject" })).toBeChecked();
  expect(screen.getByRole("textbox", { name: "Notes for the hiring team" })).toHaveValue("Weak on B");
  await user.click(screen.getByRole("button", { name: "Clear decision" }));
  expect(calls).toEqual([{ method: "DELETE", url: "/api/evaluations/att1/review", body: undefined }]);
  expect(await screen.findByText("Not decided yet.")).toBeVisible();
  expect(screen.getByRole("radio", { name: "Reject" })).not.toBeChecked();
  expect(screen.getByRole("textbox", { name: "Notes for the hiring team" })).toHaveValue("");
  expect(screen.queryByRole("button", { name: "Clear decision" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent("Decision cleared");
});

it("allow retake asks in the app dialog", async () => {
  const user = userEvent.setup();
  const confirm = vi.spyOn(window, "confirm");
  const calls = setup(detail({ canRetake: true }), { "POST /api/invitations/inv1/retake": () => json({}) });
  await user.click(await screen.findByRole("button", { name: "Allow retake" }));
  const dialog = screen.getByRole("dialog", { name: "Allow retake" });
  expect(dialog).toHaveTextContent(
    "Allow Ana Pop to take Backend round again? The earlier attempt is kept and the new one counts as a candidate this month.",
  );
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls).toEqual([]);

  await user.click(screen.getByRole("button", { name: "Allow retake" }));
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Allow retake" }));
  expect(calls).toEqual([{ method: "POST", url: "/api/invitations/inv1/retake", body: undefined }]);
  expect(await screen.findByText("Ana Pop can take Backend round again.")).toBeVisible();
  expect(await screen.findByRole("heading", { level: 1, name: "Ana Pop" })).toBeVisible();
  await vi.waitFor(() => expect(screen.queryByRole("button", { name: "Allow retake" })).toBeNull());
  expect(confirm).not.toHaveBeenCalled();
});

it("allow retake shows only while the project is active", async () => {
  for (const status of ["suspended", "archived"] as const) {
    setup(detail({ canRetake: true, project: { id: "p1", name: "Backend round", status } }));
    expect(await screen.findByRole("heading", { level: 1, name: "Ana Pop" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Allow retake" }), status).toBeNull();
    cleanup();
  }
});

it("activity lists the events with their section", async () => {
  setup(detail());
  const card = (await screen.findByRole("heading", { name: "Activity during the assessment" })).closest(".card")!;
  expect(text(card)).toContain("The candidate left the page 1 time (0:30 away), pasted 1 time.");
  expect([...card.querySelectorAll(".evlist li")].map((li) => li.textContent)).toEqual([
    "1:00Left the page · section A",
    "1:30Came back after 0:30 · section A",
    "3:20Pasted text · section B",
  ]);
  // The timeline shows letters; the names are listed under it.
  expect([...card.querySelectorAll(".tl-names li")].map((li) => li.textContent)).toEqual(["AReading", "BDesign"]);
  expect(card).toHaveTextContent(
    "Candidates are told this is recorded. It is what the candidate's browser reported, so treat it as an indication, not proof. Leaving can have innocent reasons, such as a notification or a dropped connection: ask before drawing conclusions.",
  );
  expect(card).not.toHaveTextContent("received after time");
});

it("activity says how many answers came in after time on an offline report", async () => {
  setup(detail({ offlineLateAnswers: 2 }));
  const card = (await screen.findByRole("heading", { name: "Activity during the assessment" })).closest(".card")!;
  expect(card).toHaveTextContent("2 answers were received after time, allowed because the candidate's page reported a lost connection.");
});

it("a candidate who stayed on the page", async () => {
  setup(detail({ events: [] }));
  const card = (await screen.findByRole("heading", { name: "Activity during the assessment" })).closest(".card")!;
  expect(text(card)).toContain("The candidate stayed on the page the whole time.");
  expect(card.querySelector(".evlist")).toBeNull();
});

it("closing the page is listed in red with the time until it was opened again", async () => {
  setup(
    detail({
      events: [
        { t: start + 60_000, k: "leave", s: 0 },
        { t: start + 60_300, k: "close", s: 0 },
        { t: start + 150_000, k: "reopen", s: 0 },
      ],
    }),
  );
  const card = (await screen.findByRole("heading", { name: "Activity during the assessment" })).closest(".card")!;
  expect(text(card)).toContain("The candidate closed the page 1 time (1:30 until it was opened again).");
  expect([...card.querySelectorAll(".evlist li")].map((li) => li.textContent)).toEqual([
    "1:00Closed or reloaded the page · section A",
    "2:30Opened the test again after 1:30 · section A",
  ]);
  expect([...card.querySelectorAll(".evlist .ev-inc")].map((b) => b.textContent)).toEqual([
    "Closed or reloaded the page",
    "Opened the test again",
  ]);
});

it("the decision radios and notes have labels", async () => {
  setup(detail());
  const group = await screen.findByRole("radiogroup", { name: "Decision" });
  expect(within(group).getAllByRole("radio").map((r) => r.getAttribute("value"))).toEqual(["advance", "hold", "reject"]);
  for (const name of ["Advance", "Hold", "Reject"]) expect(within(group).getByRole("radio", { name })).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Notes for the hiring team" })).toHaveAttribute("maxlength", "2000");
});

it("download pdf shows preparing and saves the file", async () => {
  const user = userEvent.setup();
  const logo = { dataUrl: "data:image/png;base64,AAAA", width: 200, height: 50 };
  vi.mocked(loadLogo).mockResolvedValue(logo);
  let done = () => {};
  vi.mocked(downloadEvaluationPdf).mockReturnValue(new Promise<void>((r) => (done = r)));
  const d = detail();
  setup(d, {}, { brandColor: "#00897b", logoUrl: "/api/logos/w1/abc" });
  await user.click(await screen.findByRole("button", { name: "Download PDF" }));
  const busy = await screen.findByRole("button", { name: "Preparing…" });
  expect(busy).toBeDisabled();
  expect(loadLogo).toHaveBeenCalledWith("/api/logos/w1/abc");
  expect(downloadEvaluationPdf).toHaveBeenCalledWith(JSPDF, d, { name: "Acme", color: "#00897b", logo });
  done();
  expect(await screen.findByRole("button", { name: "Download PDF" })).toBeEnabled();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("a pdf that can't be created shows an error", async () => {
  const user = userEvent.setup();
  vi.mocked(downloadEvaluationPdf).mockRejectedValue(new Error("load"));
  setup(detail());
  await user.click(await screen.findByRole("button", { name: "Download PDF" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The PDF couldn't be created. Check your connection and try again.");
  expect(loadLogo).not.toHaveBeenCalled();
  expect(downloadEvaluationPdf).toHaveBeenCalledWith(JSPDF, expect.anything(), { name: "Acme", color: "", logo: null });
  expect(screen.getByRole("button", { name: "Download PDF" })).toBeEnabled();
});

it("a pdf whose code is gone after a release asks for a reload", async () => {
  const user = userEvent.setup();
  vi.mocked(loadJsPdf).mockRejectedValue(new TypeError("Failed to fetch dynamically imported module"));
  setup(detail());
  await user.click(await screen.findByRole("button", { name: "Download PDF" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Vettora was updated since you opened this page. Reload the page, then download the PDF again.",
  );
  expect(downloadEvaluationPdf).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Download PDF" })).toBeEnabled();
});

it("an attempt in progress has no pdf", async () => {
  setup(detail({ status: "in_progress", grade: null, clock: { ...detail().clock, submittedAt: null } }));
  expect(await screen.findByText("This attempt is still in progress.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Download PDF" })).toBeNull();
});
