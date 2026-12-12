import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { TakeView } from "../src/api";
import { DEFAULT_BRAND, palette } from "../src/theme/palette";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function open(res: Response | ((url: string, init?: RequestInit) => Response | Promise<Response>), path = "/a/tok123") {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => (typeof res === "function" ? res(url, init) : res));
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const view = (state: TakeView["state"]): TakeView => ({
  opensAt: null,
  now: 0,
  workspaceName: "Acme",
  projectName: "Backend round",
  candidateName: "Ana Popescu",
  state,
  welcome: "",
  privacyNotice: "",
  brandColor: "",
  logoUrl: null,
  timeFactor: 1,
  intro: null,
  submittedAt: null,
  autoSubmitted: false,
  startedAt: null,
});

it("says the link has expired", async () => {
  open(json(view("expired")));
  expect(await screen.findByText("This link has expired. Ask Acme for a new one.")).toBeVisible();
});

it("says the assessment is closed", async () => {
  open(json(view("closed")));
  expect(await screen.findByText("This assessment is closed.")).toBeVisible();
});

it("TakePage shows the paused message", async () => {
  open(json(view("paused")));
  expect(
    await screen.findByText("Acme has paused this assessment for now. Your link stays valid, so try again later."),
  ).toBeVisible();
});

it("unavailable shows its message", async () => {
  open(json(view("unavailable")));
  expect(await screen.findByText("This assessment isn't available right now. The hiring team has been told.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Backend round" })).toBeVisible();
});

it("shows the API's message for an unknown link", async () => {
  open(json({ error: "This link is not valid." }, 404));
  expect(await screen.findByRole("alert")).toHaveTextContent("This link is not valid.");
});

const intro = (over: Partial<NonNullable<TakeView["intro"]>> = {}): NonNullable<TakeView["intro"]> => ({
  title: "Backend screening",
  description: "A short check of your skills.",
  totalTimeMinutes: 40,
  candidateFields: [
    { title: "Full name", type: "TEXT", required: true },
    { title: "Phone", type: "TEXT" },
    { title: "Assessment date", type: "TEXT", required: true },
  ],
  sections: [
    { title: "Basics", questionCount: 5, timeLimitMinutes: 10 },
    { title: "Code", questionCount: 3 },
  ],
  ...over,
});
const available = (over: Partial<TakeView> = {}): TakeView => ({
  ...view("available"),
  welcome: "Find a quiet spot.",
  privacyNotice: "We keep your answers.",
  intro: intro(),
  ...over,
});

it("shows the intro with extra time and the rules", async () => {
  open(json(available({ timeFactor: 1.5 })));
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  expect(screen.getByText("A short check of your skills.")).toBeVisible();
  expect(screen.getByText("Acme")).toBeVisible();
  expect(screen.getAllByText("1 hour")[0]).toBeVisible();
  expect(screen.getByText(/^You have/)).toHaveTextContent(/^You have 1 hour in total, including 50% extra time\./);
  expect(screen.getByText("8 questions")).toBeVisible();
  expect(screen.getByText("2 sections")).toBeVisible();
  expect(screen.getByText("Find a quiet spot.")).toBeVisible();
  expect(screen.getByText(/in total, including 50% extra time\. The timer starts/)).toBeVisible();
  expect(screen.getByText(/Each section has its own time\./)).toBeVisible();
  expect(screen.getByText(/You can't go back to a section/)).toBeVisible();
  expect(screen.getByText(/connection drops/)).toBeVisible();
  expect(screen.getByRole("row", { name: /Basics/ })).toHaveTextContent("Basics515 minutes");
  expect(screen.getByRole("row", { name: /Code/ })).toHaveTextContent("Code3—");
});

it("leaves out the extra-time and section-time rules when they do not apply", async () => {
  open(json(available({ intro: intro({ sections: [{ title: "Basics", questionCount: 1 }] }) })));
  expect(await screen.findByText("1 question")).toBeVisible();
  expect(screen.queryByText(/extra time/)).toBeNull();
  expect(screen.queryByText(/Each section has its own time/)).toBeNull();
});

it("the practice question gives feedback", async () => {
  open(json(available()));
  await screen.findByText("Practice: which of these is a day of the week?");
  await userEvent.click(screen.getByRole("radio", { name: "January" }));
  expect(screen.getByRole("status")).toHaveTextContent("Not quite: the answer is Monday.");
  await userEvent.click(screen.getByRole("radio", { name: "Monday" }));
  expect(screen.getByRole("status")).toHaveTextContent("Correct.");
});

it("inputs and the consent box have labels", async () => {
  open(json(available()));
  expect(await screen.findByLabelText(/Full name/)).toHaveValue("Ana Popescu");
  expect(screen.getByLabelText("Phone")).toHaveValue("");
  expect(
    screen.getByLabelText("I have read the privacy notice and I agree to take this assessment under these conditions."),
  ).not.toBeChecked();
  await userEvent.click(screen.getByText("Read the privacy notice"));
  await waitFor(() => expect(screen.getByText("We keep your answers.")).toBeVisible());
});

it("the details, the privacy notice and the consent row are at least 44 px high", async () => {
  open(json(available()));
  expect(await screen.findByLabelText(/Full name/)).toHaveStyle({ minHeight: "44px" });
  expect(screen.getByRole("button", { name: "Read the privacy notice" })).toHaveStyle({ minHeight: "44px" });
  const consent = screen.getByText("I have read the privacy notice and I agree to take this assessment under these conditions.");
  expect(consent.tagName).toBe("LABEL");
  expect(consent).toHaveStyle({ minHeight: "44px" });
});

it("begin needs the consent box", async () => {
  const fetchMock = open(json(available()));
  await userEvent.click(await screen.findByRole("button", { name: "Begin assessment" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Tick the box to agree before you begin.");
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("begin sends the fields and opens the test", async () => {
  const fetchMock = open((_url, init) => (init?.method === "POST" ? json({ attemptId: "a1" }, 201) : json(available())));
  const name = await screen.findByLabelText(/Full name/);
  await userEvent.clear(name);
  await userEvent.type(name, "Ana P.");
  await userEvent.type(screen.getByLabelText("Phone"), "0700");
  // The date field is not asked: the day is sent for it.
  expect(screen.queryByLabelText(/Assessment date/)).toBeNull();
  await userEvent.click(screen.getByLabelText(/I have read the privacy notice/));
  await userEvent.click(screen.getByRole("button", { name: "Begin assessment" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/a/tok123/test"));
  const post = fetchMock.mock.calls.find(([, i]) => i?.method === "POST")!;
  expect(post[0]).toBe("/api/take/tok123/begin");
  expect(JSON.parse(post[1]!.body as string)).toEqual({ fields: ["Ana P.", "0700", expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)], consent: true });
});

it("shows the API's message when begin is refused", async () => {
  open((_u, init) => (init?.method === "POST" ? json({ error: "Fill in Full name." }, 400) : json(available())));
  await userEvent.click(await screen.findByLabelText(/I have read the privacy notice/));
  await userEvent.click(screen.getByRole("button", { name: "Begin assessment" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Fill in Full name.");
});

it("a 409 on begin reloads the view and follows it", async () => {
  let started = false;
  open((_u, init) => {
    if (init?.method === "POST") {
      started = true;
      return json({ error: "You have already started this assessment. Open your link again to continue." }, 409);
    }
    return json(started ? view("in_progress") : available());
  });
  await userEvent.click(await screen.findByLabelText(/I have read the privacy notice/));
  await userEvent.click(screen.getByRole("button", { name: "Begin assessment" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/a/tok123/test"));
});

it("in progress goes to the test", async () => {
  open(json(view("in_progress")));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/a/tok123/test"));
});

it("submitted shows the thank-you screen", async () => {
  open(json({ ...view("submitted"), submittedAt: 1 }));
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  expect(screen.getByText("Your answers were submitted. The hiring team will review them and contact you.")).toBeVisible();
});

it("answers still on the device are sent when the link reopens after the time ran out", async () => {
  // Offline at the total deadline, page closed, link reopened within the offline grace.
  const started = 1_000_000;
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([
      { attempt: started, sectionIndex: 1, answers: { q4: ["B"] }, times: { q4: 3000 }, numbers: { q4: 4 } },
      { attempt: started - 1, sectionIndex: 0, answers: { q1: ["A"] }, times: {}, numbers: { q1: 1 } },
    ]),
  );
  const fetchMock = open((_u, init) =>
    init?.method === "PUT"
      ? json({ accepted: ["q4"], rejected: [], view: {} })
      : json({ ...view("submitted"), submittedAt: 2, autoSubmitted: true, startedAt: started }),
  );
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  await waitFor(() => expect(localStorage.getItem("vettora-answers:tok123")).toBeNull());
  const puts = fetchMock.mock.calls.filter(([, i]) => i?.method === "PUT");
  expect(puts).toHaveLength(1);
  expect(puts[0]![0]).toBe("/api/take/tok123/answers");
  expect(JSON.parse(puts[0]![1]!.body as string)).toEqual({
    sectionIndex: 1,
    offline: true,
    answers: { q4: ["B"] },
    times: { q4: 3000 },
  });
});

it("begin forgets answers an earlier attempt left on the device", async () => {
  localStorage.setItem(
    "vettora-answers:tok123",
    JSON.stringify([{ attempt: 1, sectionIndex: 0, answers: { q1: ["A"] }, times: {}, numbers: { q1: 1 } }]),
  );
  open((_url, init) => (init?.method === "POST" ? json({ attemptId: "a2" }, 201) : json(available())));
  await userEvent.click(await screen.findByLabelText(/I have read the privacy notice/));
  await userEvent.click(screen.getByRole("button", { name: "Begin assessment" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/a/tok123/test"));
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("the thank-you screen says when the time ran out", async () => {
  open(json({ ...view("submitted"), submittedAt: 1, autoSubmitted: true }));
  expect(
    await screen.findByText("Your answers were submitted when the time ran out. The hiring team will review them and contact you."),
  ).toBeVisible();
});

it("the intro shows the workspace logo and colour", async () => {
  open(json(available({ brandColor: "#2e7d32", logoUrl: "/api/logos/w1/0123456789abcdef" })));
  await screen.findByRole("heading", { name: "Backend screening" });
  expect(screen.getByTestId("company-mark").querySelector("img")).toHaveAttribute("src", "/api/logos/w1/0123456789abcdef");
  expect(document.getElementById("brandcss")?.textContent).toContain(`--hero1:light-dark(${palette("#2e7d32").hero1.join(",")})`);
});

it("an empty brand colour means the default brand", async () => {
  open(json(available({ brandColor: "" })));
  await screen.findByRole("heading", { name: "Backend screening" });
  expect(screen.getByTestId("company-mark").querySelector("img")).toBeNull();
  expect(document.getElementById("brandcss")?.textContent).toContain(`--hero1:light-dark(${palette(DEFAULT_BRAND).hero1.join(",")})`);
});

it("the link state pages show the company's logo and name, and Vettora only in the footer", async () => {
  open(json({ ...view("paused"), logoUrl: "/api/logos/w1/0123456789abcdef" }));
  await screen.findByText("Acme has paused this assessment for now. Your link stays valid, so try again later.");
  const mark = within(screen.getByTestId("state-card")).getByTestId("company-mark");
  expect(mark.querySelector("img")).toHaveAttribute("src", "/api/logos/w1/0123456789abcdef");
  expect(mark).toHaveTextContent("Acme");
  expect(screen.getByTestId("state-card").querySelector("img[src='/brand/vettora-icon.svg']")).toBeNull();
  expect(screen.getByTestId("powered-by")).toHaveTextContent(/Powered by\s*Vettora/);
});

it("without a company logo the slot keeps only the company name", async () => {
  open(json(view("expired")));
  await screen.findByText("This link has expired. Ask Acme for a new one.");
  const mark = within(screen.getByTestId("state-card")).getByTestId("company-mark");
  expect(mark.querySelector("img")).toBeNull();
  expect(mark).toHaveTextContent("Acme");
  expect(screen.getByTestId("powered-by")).toBeVisible();
});

it("before the company is known the card has no logo at all", async () => {
  open(json({ error: "This link isn't valid." }, 404));
  await screen.findByText("This link isn't valid.");
  expect(within(screen.getByTestId("state-card")).queryByTestId("company-mark")).toBeNull();
  expect(screen.getByTestId("state-card").querySelector("img")).toBeNull();
  expect(screen.getByTestId("powered-by")).toBeVisible();
});

const STARTED = 1_000_000;
const entry = (sectionIndex: number, id: string, number: number, attempt = STARTED) => ({
  attempt,
  sectionIndex,
  answers: { [id]: ["B"] },
  times: {},
  numbers: { [id]: number },
});
const submitted = (): TakeView => ({ ...view("submitted"), submittedAt: 2, autoSubmitted: true, startedAt: STARTED });
const puts = (f: ReturnType<typeof open>) => f.mock.calls.filter(([, i]) => i?.method === "PUT");

it("thank-you sends answers left on the device and names late ones", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(0, "q2", 2), entry(1, "q4", 4)]));
  const fetchMock = open((_u, init) => {
    if (init?.method !== "PUT") return json(submitted());
    const ids = Object.keys(JSON.parse(init.body as string).answers as object);
    return json({ accepted: [], rejected: ids, view: {} });
  });
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  expect(
    await screen.findByText("2 answers arrived after the time limit and did not count: questions 2, 4."),
  ).toBeVisible();
  expect(puts(fetchMock)).toHaveLength(2);
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("thank-you retries sending when back online", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(1, "q4", 4)]));
  let down = true;
  const fetchMock = open((_u, init) => {
    if (init?.method !== "PUT") return json(submitted());
    if (down) throw new TypeError("network");
    return json({ accepted: ["q4"], rejected: [], view: {} });
  });
  expect(await screen.findByRole("heading", { name: "Thank you, Ana!" })).toBeVisible();
  await waitFor(() => expect(puts(fetchMock)).toHaveLength(1));
  expect(JSON.parse(localStorage.getItem("vettora-answers:tok123") ?? "[]")).toEqual([
    expect.objectContaining({ attempt: STARTED, sectionIndex: 1, answers: { q4: ["B"] } }),
  ]);

  down = false;
  act(() => window.dispatchEvent(new Event("online")));
  await waitFor(() => expect(localStorage.getItem("vettora-answers:tok123")).toBeNull());
  expect(puts(fetchMock)).toHaveLength(2);
  expect(JSON.parse(puts(fetchMock)[1]![1]!.body as string)).toMatchObject({ sectionIndex: 1, offline: true });
});

it("thank-you shows a fallback when the take view fails", async () => {
  open((url) =>
    url === "/api/take/tok123"
      ? json({ error: "Something went wrong." }, 500)
      : json({
          status: "submitted",
          serverNow: STARTED + 1,
          sectionIndex: 0,
          section: null,
          deadlines: null,
          answers: {},
          flags: [],
          submittedAt: STARTED + 1,
          autoSubmitted: false,
          startedAt: STARTED,
        }),
  "/a/tok123/test",
  );
  expect(await screen.findByText("Your answers were submitted. You can close this page.")).toBeVisible();
  expect(screen.queryByText("Loading…")).toBeNull();
});

it("a retake sends the earlier attempt's saved answers before the intro", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(1, "q4", 4)]));
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  const fetchMock = open(async (url, init) => {
    if (init?.method === "PUT") {
      await held;
      return json({ accepted: ["q4"], rejected: [], view: {} });
    }
    if (url === "/api/take/tok123/attempt") return json({ status: "submitted", startedAt: STARTED });
    return json(available());
  });
  await waitFor(() => expect(fetchMock.mock.calls.some(([, i]) => i?.method === "PUT")).toBe(true));
  expect(screen.queryByRole("heading", { name: "Backend screening" })).toBeNull();
  release();
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  const put = fetchMock.mock.calls.find(([, i]) => i?.method === "PUT")!;
  expect(put[0]).toBe("/api/take/tok123/answers");
  expect(JSON.parse(put[1]!.body as string)).toMatchObject({ sectionIndex: 1, offline: true, answers: { q4: ["B"] } });
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("late answers with the same number in different sections are counted apart", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(0, "q2", 2), entry(1, "q7", 2)]));
  open((_u, init) => {
    if (init?.method !== "PUT") return json(submitted());
    const ids = Object.keys(JSON.parse(init.body as string).answers as object);
    return json({ accepted: [], rejected: ids, view: {} });
  });
  expect(
    await screen.findByText("2 answers arrived after the time limit and did not count: questions 2, 2."),
  ).toBeVisible();
});

it("a retake keeps the earlier attempt's answers when they could not be sent", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(1, "q4", 4)]));
  const fetchMock = open(async (url, init) => {
    if (init?.method === "PUT") throw new TypeError("network");
    if (url === "/api/take/tok123/attempt") return json({ status: "submitted", startedAt: STARTED });
    return json(available());
  });
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  expect(puts(fetchMock)).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem("vettora-answers:tok123") ?? "[]")).toEqual([
    expect.objectContaining({ attempt: STARTED, sectionIndex: 1, answers: { q4: ["B"] } }),
  ]);
});

it("a retake keeps the earlier attempt's answers when the attempt could not be loaded", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(1, "q4", 4)]));
  open(async (url) => {
    if (url === "/api/take/tok123/attempt") throw new TypeError("network");
    return json(available());
  });
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  expect(localStorage.getItem("vettora-answers:tok123")).not.toBeNull();
});

it("a retake forgets the earlier attempt's answers when the server refuses the attempt", async () => {
  localStorage.setItem("vettora-answers:tok123", JSON.stringify([entry(1, "q4", 4)]));
  open(async (url) => {
    if (url === "/api/take/tok123/attempt") return json({ error: "Not found." }, 404);
    return json(available());
  });
  expect(await screen.findByRole("heading", { name: "Backend screening" })).toBeVisible();
  expect(localStorage.getItem("vettora-answers:tok123")).toBeNull();
});

it("a manual start shows the instructions, but no practice, details or Begin until the team starts it", async () => {
  open(json(available({ state: "waiting", opensAt: null })));
  expect(await screen.findByRole("heading", { name: "The hiring team will start your assessment" })).toBeVisible();
  expect(screen.getByRole("heading", { name: "Before you start" })).toBeVisible();
  expect(screen.queryByText("Practice: which of these is a day of the week?")).toBeNull();
  expect(screen.queryByRole("heading", { name: "Your details" })).toBeNull();
  expect(screen.queryByRole("button", { name: /Begin assessment/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Refresh" })).toBeVisible();
});

it("a set time counts down on the server's clock", async () => {
  const now = Date.now() + 3600 * 1000; // the server is an hour ahead of this device
  open(json(available({ state: "waiting", now, opensAt: now + ((2 * 24 + 3) * 60 + 4) * 60 * 1000 + 5500 })));
  expect(await screen.findByRole("heading", { name: "The assessment opens in" })).toBeVisible();
  expect(screen.getByRole("timer")).toHaveTextContent(/^02days03hours04minutes0[56]seconds$/);
  expect(screen.queryByRole("button", { name: /Begin assessment/ })).toBeNull();
});
