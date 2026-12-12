import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { AttemptView, TakeView } from "../src/api";
import { forgetPageLoad, markStarted } from "../src/pages/take/activity";

const NOW = Date.UTC(2026, 11, 9, 10, 0, 0);
const MIN = 60_000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const section = (index = 0): NonNullable<AttemptView["section"]> => ({
  index,
  count: 2,
  id: `s${index + 1}`,
  title: index === 0 ? "Basics" : "Code",
  ...(index === 0 ? { timeLimitMinutes: 10 } : {}),
  questions: [
    { id: "q1", title: "Which is a prime?", type: "RADIO", options: ["4", "6", "7"] },
    { id: "q2", title: "Pick the even numbers.", type: "CHECKBOX", options: ["1", "2", "4"], code: "const x = 2;" },
    { id: "q3", title: "Is this the third?", type: "RADIO", options: ["Yes", "No"] },
  ],
});

const attempt = (over: Partial<AttemptView> = {}): AttemptView => ({
  status: "in_progress",
  serverNow: Date.now(),
  sectionIndex: 0,
  section: section(0),
  deadlines: { section: NOW + 10 * MIN, total: NOW + 40 * MIN },
  answers: {},
  flags: [],
  submittedAt: null,
  autoSubmitted: false,
  startedAt: NOW - 5 * MIN,
  ...over,
});

const take: TakeView = {
  opensAt: null,
  now: 0,
  workspaceName: "Acme",
  projectName: "Backend round",
  candidateName: "Ana Popescu",
  state: "in_progress",
  welcome: "",
  privacyNotice: "",
  brandColor: "",
  logoUrl: null,
  timeFactor: 1,
  intro: null,
  submittedAt: null,
  autoSubmitted: false,
  startedAt: null,
};

let online = true;
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  online = true;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.classList.remove("lg");
  forgetPageLoad();
});

type Call = { method: string; url: string; body: any; keepalive?: boolean };
type Handler = (c: Call) => Response | undefined;

/** Opens the test page against a fake server whose attempt is `state.view`. */
function open(start: AttemptView, handler: Handler = () => undefined) {
  const state = { view: start, calls: [] as Call[] };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const c: Call = {
        method: init?.method ?? "GET",
        url,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        keepalive: init?.keepalive,
      };
      state.calls.push(c);
      const custom = handler(c);
      if (custom) return custom;
      if (c.url === "/api/take/tok123") return json(take);
      if (c.url.endsWith("/answers")) {
        state.view = { ...state.view, serverNow: Date.now(), answers: { ...state.view.answers, ...c.body.answers } };
        return json({ accepted: Object.keys(c.body.answers), rejected: [], view: state.view });
      }
      if (c.url.endsWith("/flags")) {
        const flags = state.view.flags.filter((f) => f !== c.body.questionId);
        state.view = { ...state.view, serverNow: Date.now(), flags: c.body.flagged ? [...flags, c.body.questionId] : flags };
        return json(state.view);
      }
      if (c.url.endsWith("/events")) return new Response(null, { status: 204 });
      return json({ ...state.view, serverNow: Date.now() });
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/a/tok123/test"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return state;
}
const user = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const saves = (s: { calls: Call[] }) => s.calls.filter((c) => c.method === "PUT" && c.url.endsWith("/answers"));

it("shows the section, timers and navigator", async () => {
  open(attempt());
  expect(await screen.findByText("Section 1 of 2")).toBeVisible();
  expect(screen.getByRole("heading", { level: 1, name: "Basics" })).toBeVisible();
  expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("40:00");
  expect(screen.getByRole("timer", { name: "Section time left" })).toHaveTextContent("10:00");
  const nav = screen.getByRole("navigation", { name: "Questions in this section" });
  expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["1", "2", "3"]);
  expect(screen.getByText("const x = 2;")).toBeVisible();
  expect(screen.getByText("Select all that apply.")).toBeVisible();
  expect(screen.getByText("0 of 3 answered")).toBeVisible();
  expect(screen.getByRole("button", { name: /Next section/ })).toBeVisible();

  await act(() => vi.advanceTimersByTimeAsync(61_000));
  expect(screen.getByRole("timer", { name: "Time left" })).toHaveTextContent("38:59");
});

it("the navigator moves to a question", async () => {
  open(attempt());
  await user().click(await screen.findByRole("button", { name: "Question 2" }));
  expect(screen.getByRole("checkbox", { name: /1/ })).toHaveFocus();
});

it("hides the section timer when the section has no limit", async () => {
  open(attempt({ sectionIndex: 1, section: section(1) }));
  expect(await screen.findByText("Section 2 of 2")).toBeVisible();
  expect(screen.queryByRole("timer", { name: "Section time left" })).toBeNull();
  expect(screen.getByRole("button", { name: /Submit assessment/ })).toBeVisible();
});

it("choosing an option saves it", async () => {
  const s = open(attempt());
  const u = user();
  await u.click(await screen.findByRole("radio", { name: /7/ }));
  await waitFor(() => expect(saves(s)).toHaveLength(1));
  expect(saves(s)[0]!.body).toMatchObject({ sectionIndex: 0, offline: false, answers: { q1: ["7"] } });

  await u.click(screen.getByRole("checkbox", { name: /4/ }));
  await u.click(screen.getByRole("checkbox", { name: /2/ }));
  await waitFor(() => expect(saves(s).at(-1)!.body.answers).toEqual({ q2: ["2", "4"] }));
  expect(screen.getByText("2 of 3 answered")).toBeVisible();
  expect(screen.getByRole("button", { name: "Question 1, answered" })).toHaveAttribute("data-answered", "true");
  expect(screen.getByRole("button", { name: "Question 3" })).not.toHaveAttribute("data-answered");
});

it("keys 1–9 choose an option of the focused question", async () => {
  const s = open(attempt());
  const u = user();
  const flag = await screen.findByRole("button", { name: "Flag question 3" });
  flag.focus();
  await u.keyboard("2");
  expect(screen.getByRole("radio", { name: /No/ })).toBeChecked();
  await waitFor(() => expect(saves(s).at(-1)!.body.answers).toEqual({ q3: ["No"] }));
  await u.keyboard("9");
  expect(screen.getByRole("radio", { name: /No/ })).toBeChecked();
});

it("number keys answer the focused question after the move to Radio cards", async () => {
  open(attempt());
  const u = user();
  const card = await screen.findByRole("group", { name: /Which is a prime\?/ });
  expect(card).toHaveAttribute("id", "q-0");
  card.focus();
  await u.keyboard("2");
  expect(screen.getByRole("radio", { name: "6" })).toBeChecked();
  expect(card).toContainElement(document.activeElement as HTMLElement);
  // Tab order as before: a question's radios are one tab stop, so Tab goes on to the next question's flag and then to
  // that question's first answer.
  await u.tab();
  expect(screen.getByRole("button", { name: "Flag question 2" })).toHaveFocus();
  await u.tab();
  expect(screen.getByRole("checkbox", { name: "1" })).toHaveFocus();
});

it("clicking a question card lets keys 1–9 choose", async () => {
  const s = open(attempt());
  const u = user();
  await u.click(await screen.findByText("Is this the third?"));
  expect(screen.getByRole("group", { name: /Is this the third\?/ })).toHaveFocus();
  await u.keyboard("2");
  expect(screen.getByRole("radio", { name: /No/ })).toBeChecked();
  await waitFor(() => expect(saves(s).at(-1)!.body.answers).toEqual({ q3: ["No"] }));
});

it("flagging marks the navigator", async () => {
  const s = open(attempt());
  const u = user();
  const flag = await screen.findByRole("button", { name: "Flag question 2" });
  await u.click(flag);
  expect(flag).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Question 2, flagged" })).toHaveAttribute("data-flagged", "true");
  expect(screen.getByText("0 of 3 answered · 1 flagged")).toBeVisible();
  await waitFor(() =>
    expect(s.calls.find((c) => c.url.endsWith("/flags"))?.body).toEqual({ questionId: "q2", flagged: true }),
  );
  await u.click(screen.getByRole("checkbox", { name: /4/ }));
  expect(screen.getByRole("button", { name: "Question 2, answered, flagged" })).toBeVisible();
});

it("next asks with the unanswered and flagged counts", async () => {
  const s = open(attempt({ answers: { q1: ["7"] }, flags: ["q3"] }));
  const u = user();
  await u.click(await screen.findByRole("button", { name: /Next section/ }));
  const dlg = await screen.findByRole("dialog", { name: "Go to the next section?" });
  expect(dlg).toHaveTextContent(
    "2 questions in this section are not answered. 1 question is flagged to come back to. You can't come back to this section.",
  );
  // Touch targets on candidate pages are at least 44 px (the theme's default button is 42 px).
  for (const b of within(dlg).getAllByRole("button")) expect(b).toHaveStyle({ minHeight: "44px" });
  await u.click(within(dlg).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(s.calls.some((c) => c.url.endsWith("/next"))).toBe(false);

  await u.click(screen.getByRole("button", { name: /Next section/ }));
  s.view = attempt({ sectionIndex: 1, section: section(1), deadlines: { section: NOW + 40 * MIN, total: NOW + 40 * MIN } });
  await u.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Next section" }));
  expect(await screen.findByText("Section 2 of 2")).toBeVisible();
  expect(s.calls.find((c) => c.url.endsWith("/next"))?.body).toEqual({ sectionIndex: 0 });
});

it("submit goes to the thank-you screen", async () => {
  const s = open(attempt({ sectionIndex: 1, section: section(1), answers: { q1: ["7"], q2: ["2"], q3: ["No"] } }));
  const u = user();
  await u.click(await screen.findByRole("button", { name: /Submit assessment/ }));
  const dlg = await screen.findByRole("dialog", { name: "Submit your answers?" });
  expect(dlg).toHaveTextContent("You can't change your answers after you submit.");
  expect(dlg).not.toHaveTextContent("not answered");
  s.view = { ...attempt(), status: "submitted", section: null, deadlines: null, submittedAt: NOW };
  await u.click(within(dlg).getByRole("button", { name: "Submit" }));
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  expect(s.calls.find((c) => c.url.endsWith("/submit"))?.body).toEqual({ sectionIndex: 1 });
});

it("while the answers are sent, a spinner covers the page and Submit can't be pressed again", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const s = open(attempt({ sectionIndex: 1, section: section(1), answers: { q1: ["7"], q2: ["2"], q3: ["No"] } }), (c) =>
    c.url.endsWith("/submit") ? (held.then(() => json(s.view)) as unknown as Response) : undefined,
  );
  const u = user();
  await u.click(await screen.findByRole("button", { name: /Submit assessment/ }));
  await u.click(within(await screen.findByRole("dialog", { name: "Submit your answers?" })).getByRole("button", { name: "Submit" }));
  expect(await screen.findByText("Submitting your answers…")).toBeVisible();
  expect(screen.getByText("Please wait and don't close this page.")).toBeVisible();
  const under = screen.getByTestId("test-body");
  expect(under).toHaveAttribute("inert");
  expect(within(under).getByRole("button", { name: /Submit assessment/, hidden: true })).toBeDisabled();
  s.view = { ...attempt(), status: "submitted", section: null, deadlines: null, submittedAt: NOW };
  release();
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  expect(s.calls.filter((c) => c.url.endsWith("/submit"))).toHaveLength(1);
});

it("a failed submit removes the spinner and the page can be used again", async () => {
  open(attempt({ sectionIndex: 1, section: section(1) }), (c) =>
    c.url.endsWith("/submit") ? json({ error: "Something went wrong. Try again." }, 500) : undefined,
  );
  const u = user();
  await u.click(await screen.findByRole("button", { name: /Submit assessment/ }));
  await u.click(within(await screen.findByRole("dialog", { name: "Submit your answers?" })).getByRole("button", { name: "Submit" }));
  await waitFor(() => expect(screen.queryByText("Submitting your answers…")).not.toBeInTheDocument());
  expect(screen.getByTestId("test-body")).not.toHaveAttribute("inert");
  expect(screen.getByRole("button", { name: /Submit assessment/ })).toBeEnabled();
});

it("shows the offline bar and the late-answer notice", async () => {
  let late = false;
  const s = open(attempt(), (c) => {
    if (c.url.endsWith("/answers") && late) {
      return json({ accepted: [], rejected: Object.keys(c.body.answers), view: s.view });
    }
    return undefined;
  });
  const u = user();
  await screen.findByText("Section 1 of 2");

  online = false;
  act(() => window.dispatchEvent(new Event("offline")));
  await u.click(screen.getByRole("radio", { name: /7/ }));
  await u.click(screen.getByRole("radio", { name: /Yes/ }));
  expect(await screen.findByText("You're offline. Your latest answers are not saved yet.")).toBeVisible();
  expect(saves(s)).toHaveLength(0);

  late = true;
  online = true;
  act(() => window.dispatchEvent(new Event("online")));
  expect(
    await screen.findByText("2 answers arrived after the time limit and did not count: questions 1, 3."),
  ).toBeVisible();
  expect(saves(s)[0]!.body).toMatchObject({ offline: true, answers: { q1: ["7"], q3: ["Yes"] } });
  expect(screen.queryByText("You're offline. Your latest answers are not saved yet.")).toBeNull();
});

it("warns at 5 and 1 minutes", async () => {
  open(attempt({ deadlines: { section: NOW + 3 * MIN, total: NOW + 5 * MIN + 2000 } }));
  await screen.findByText("Section 1 of 2");
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(screen.getByText("5 minutes left in total.")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(2 * MIN));
  expect(screen.getByText("1 minute left in this section.")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(2 * MIN));
  expect(screen.getByText("1 minute left in total. Unanswered questions score 0.")).toBeVisible();
});

it("reloads the attempt when the section time ends", async () => {
  const s = open(attempt({ deadlines: { section: NOW + 2000, total: NOW + 40 * MIN } }));
  await screen.findByText("Section 1 of 2");
  const loads = () => s.calls.filter((c) => c.method === "GET" && c.url.endsWith("/attempt")).length;
  expect(loads()).toBe(1);
  s.view = attempt({ sectionIndex: 1, section: section(1), deadlines: { section: NOW + 40 * MIN, total: NOW + 40 * MIN } });
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(await screen.findByText("Time for that section ended. The next section has started.")).toBeVisible();
  expect(screen.getByText("Section 2 of 2")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(loads()).toBe(2);
});

it("goes to the thank-you screen when the total time ends", async () => {
  const s = open(attempt({ deadlines: { section: NOW + 2000, total: NOW + 2000 } }));
  await screen.findByText("Section 1 of 2");
  s.view = { ...attempt(), status: "submitted", section: null, deadlines: null, submittedAt: NOW + 2000, autoSubmitted: true };
  await act(() => vi.advanceTimersByTimeAsync(2500));
  expect(await screen.findByText("Time is up. Your answers were submitted.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  expect(screen.getByText(/submitted when the time ran out/)).toBeVisible();
});

it("records leaving, returning, copy and paste", async () => {
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  act(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    fireEvent.copy(document);
    fireEvent.paste(document);
  });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  const batches = s.calls.filter((c) => c.url.endsWith("/events"));
  expect(batches.every((c) => c.keepalive)).toBe(true);
  const sent = batches.flatMap((c) => c.body.events);
  // The test opened without being started on this page load: a reopen.
  expect(sent.map((e: { k: string }) => e.k)).toEqual(["reopen", "leave", "return", "copy", "paste"]);
});

it("the test page right after starting is no reopen; unloading the page records a close", async () => {
  markStarted("tok123");
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  act(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await waitFor(() => expect(s.calls.filter((c) => c.url.endsWith("/events"))).toHaveLength(1));
  expect(s.calls.find((c) => c.url.endsWith("/events"))!.body.events.map((e: { k: string }) => e.k)).toEqual(["leave", "close"]);
});

it("a page kept in the back/forward cache is no close", async () => {
  markStarted("tok123");
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  const hide = new Event("pagehide");
  Object.defineProperty(hide, "persisted", { value: true });
  act(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(hide);
  });
  await waitFor(() => expect(s.calls.filter((c) => c.url.endsWith("/events"))).toHaveLength(1));
  expect(s.calls.find((c) => c.url.endsWith("/events"))!.body.events.map((e: { k: string }) => e.k)).toEqual(["leave"]);
});

it("timers, questions and flags have accessible names", async () => {
  open(attempt({ flags: ["q1"] }));
  const u = user();
  await screen.findByText("Section 1 of 2");
  expect(screen.getAllByRole("timer").map((t) => t.getAttribute("aria-label"))).toEqual(["Section time left", "Time left"]);
  expect(screen.getByRole("group", { name: /Which is a prime\?/ })).toBeVisible();
  expect(screen.getByRole("button", { name: "Flag question 1" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Flag question 2" })).toHaveAttribute("aria-pressed", "false");
  const size = screen.getByRole("button", { name: "Larger text" });
  expect(size).toHaveAttribute("aria-pressed", "false");
  await u.click(size);
  expect(size).toHaveAttribute("aria-pressed", "true");
  expect(document.documentElement).toHaveClass("lg");
});

it("page hide sends events with keepalive", async () => {
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  act(() => {
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await waitFor(() => expect(s.calls.filter((c) => c.url.endsWith("/events"))).toHaveLength(1));
  const sent = s.calls.find((c) => c.url.endsWith("/events"))!;
  expect(sent.keepalive).toBe(true);
  expect(sent.body.events.map((e: { k: string }) => e.k)).toEqual(["reopen", "leave", "close"]);
});

it("page hide sends events while a timed send is still on its way", async () => {
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let first = true;
  const s = open(attempt(), (c) => {
    if (!c.url.endsWith("/events") || !first) return undefined;
    first = false;
    return held.then(() => new Response(null, { status: 204 })) as unknown as Response;
  });
  const events = () => s.calls.filter((c) => c.url.endsWith("/events"));
  await screen.findByText("Section 1 of 2");
  act(() => window.dispatchEvent(new Event("blur")));
  await act(() => vi.advanceTimersByTimeAsync(3500));
  expect(events()).toHaveLength(1);
  act(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await waitFor(() => expect(events()).toHaveLength(2));
  expect(events().map((c) => c.keepalive)).toEqual([true, true]);
  expect(events()[1]!.body.events.map((e: { k: string }) => e.k)).toEqual(["return", "close"]);
  release();
});

it("records a screen capture key: Print Screen once per press, and the snipping shortcuts the page sees", async () => {
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  act(() => {
    // Some browsers send both keydown and keyup for Print Screen: one capture.
    fireEvent.keyDown(window, { key: "PrintScreen", code: "PrintScreen" });
    fireEvent.keyUp(window, { key: "PrintScreen", code: "PrintScreen" });
  });
  await act(() => vi.advanceTimersByTimeAsync(1500));
  act(() => {
    fireEvent.keyUp(window, { key: "PrintScreen", code: "PrintScreen" });
  });
  await act(() => vi.advanceTimersByTimeAsync(1500));
  act(() => {
    fireEvent.keyDown(window, { key: "S", code: "KeyS", shiftKey: true, metaKey: true });
  });
  await act(() => vi.advanceTimersByTimeAsync(1500));
  act(() => {
    // Ordinary keys are not captures.
    fireEvent.keyDown(window, { key: "S", code: "KeyS", shiftKey: true });
    fireEvent.keyDown(window, { key: "3", code: "Digit3", metaKey: true });
  });
  await act(() => vi.advanceTimersByTimeAsync(5000));
  const sent = s.calls.filter((c) => c.url.endsWith("/events")).flatMap((c) => c.body.events);
  expect(sent.map((e: { k: string }) => e.k)).toEqual(["reopen", "capture", "capture", "capture"]);
});

it("records select once a selection of 20 characters or more stops changing, once per text", async () => {
  const s = open(attempt());
  await screen.findByText("Section 1 of 2");
  let text = "";
  vi.spyOn(document, "getSelection").mockImplementation(() => ({ toString: () => text }) as Selection);
  const select = async (t: string, wait = 600) => {
    text = t;
    act(() => void document.dispatchEvent(new Event("selectionchange")));
    await act(() => vi.advanceTimersByTimeAsync(wait));
  };
  await select("Which is a prime?"); // 17 characters: reading, not recorded
  // A selection being dragged out changes many times: one select when it settles.
  await select("Pick the even", 100);
  await select("Pick the even numbers.", 100);
  await select("Pick the even numbers. const x = 2;");
  await select("Pick the even numbers. const x = 2;"); // the same text again: not counted twice
  await select("");
  await select("Is this the third? Yes or No, which one");
  await act(() => vi.advanceTimersByTimeAsync(5000));
  const sent = s.calls.filter((c) => c.url.endsWith("/events")).flatMap((c) => c.body.events);
  expect(sent.map((e: { k: string }) => e.k)).toEqual(["reopen", "select", "select"]);
});
