import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Dashboard, Referrals } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const NOW = Date.now();
const dashboard = (over: Partial<Dashboard> = {}): Dashboard => ({
  usage: { month: "2026-12", started: 12, cap: 25, credits: 20, creditsUsed: 0, reached: false, invitesSent: 30, inviteLimit: 250 },
  projects: { active: 3, ready: 1, draft: 0, activatedThisMonth: 1 },
  inProgress: { count: 7, startedToday: 3 },
  submittedToday: 3,
  waiting: {
    count: 5,
    oldestAt: NOW - 2 * 86_400_000,
    items: [
      { attemptId: "a1", candidateName: "Lena Ortiz", projectName: "Senior Data Engineer", percent: 88, submittedAt: NOW },
      { attemptId: "a2", candidateName: "Hannah Weiss", projectName: "Warehouse Supervisor", percent: 43, submittedAt: NOW },
    ],
  },
  score: { thisMonth: 72, lastMonth: 68 },
  week: {
    days: ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"],
    submitted: [3, 6, 4, 8, 5, 1, 0],
  },
  funnel: { invited: 46, started: 31, submitted: 24, decided: 19 },
  activeProjects: [{ id: "p1", name: "Senior Data Engineer", status: "active", since: NOW, invited: 18, started: 14, submitted: 11 }],
  decisions: [
    { attemptId: "a9", by: "Ines Costa", candidateName: "Priya Nair", projectName: "Senior Data Engineer", decision: "advance", at: NOW },
  ],
  ...over,
});
const referrals = (over: Partial<Referrals> = {}): Referrals => ({
  code: "abc123def0",
  credits: 20,
  earned: 20,
  limit: 100,
  perReferral: 10,
  joined: 2,
  invited: 3,
  emailsLeft: 19,
  rows: [
    { id: "r1", name: "Linden Dental Group", status: "earned", at: NOW, credits: 10 },
    { id: "r2", name: "Sandstone Clinics", status: "signed_up", at: NOW, credits: 0 },
    { id: "r3", name: "hello@bakery.example", status: "invited", at: Date.UTC(2026, 11, 9), credits: 0 },
  ],
  joinedThrough: null,
  ...over,
});

function setup(d: Dashboard, r: Referrals, onPost?: (body: unknown) => Response) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/me")
      return json({
        user: { id: "u1", name: "Maya Lind", email: "maya@example.test", emailVerified: true },
        workspaces: [{ id: "w1", name: "Northwind Hiring", role: "member", dpaAccepted: true }],
        currentWorkspaceId: "w1",
        platformAdmin: false,
        blockedOwned: [],
        twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
      });
    if (url === "/api/dashboard") return json(d);
    if (url === "/api/referrals" && method === "GET") return json(r);
    if (url === "/api/referrals" && method === "POST") return onPost!(JSON.parse(String(init!.body)));
    return json({ error: `unexpected ${method} ${url}` }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

it("is the app's home: greets, says what needs attention and links to it", async () => {
  setup(dashboard(), referrals());
  expect(await screen.findByRole("heading", { level: 1, name: /, Maya$/ })).toBeVisible();
  expect(screen.getByText(/3 candidates submitted/).closest("p")).toHaveTextContent(
    "3 candidates submitted today and 5 are waiting for your decision.",
  );
  expect(screen.getByRole("link", { name: "Review 5 candidates" })).toHaveAttribute("href", "/app/evaluations/a1");
  expect(screen.getByRole("link", { name: "New project" })).toHaveAttribute("href", "/app/projects");
  expect(screen.getByRole("img", { name: "12 of 25 candidates this month, plus 20 credits" })).toBeVisible();
  // The rail: the logo is home and current; Projects has its own page.
  expect(screen.getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");
  expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute("href", "/app/projects");
});

it("shows the key numbers, the waiting list, the week and the projects", async () => {
  setup(dashboard(), referrals());
  const tiles = await screen.findAllByTestId("stat");
  expect(tiles.map((s) => s.firstElementChild!.textContent)).toEqual([
    "Active projects",
    "Candidates in progress",
    "Waiting for your decision",
    "Average score this month",
  ]);
  expect(screen.getByText("+1 this month")).toBeVisible();
  expect(screen.getByText("3 started today")).toBeVisible();
  expect(screen.getByText("Oldest 2 days ago")).toBeVisible();
  expect(screen.getByText("72%")).toBeVisible();
  expect(screen.getByText("+4 pts vs last month")).toBeVisible();

  const waiting = screen.getByRole("region", { name: "Waiting for your decision" });
  expect(within(waiting).getByRole("link", { name: "Open Lena Ortiz's result" })).toHaveAttribute("href", "/app/evaluations/a1");
  expect(within(waiting).getByText("88%")).toBeVisible();

  const week = screen.getByRole("region", { name: "This week" });
  expect(within(week).getByText("27 submissions in 7 days")).toBeVisible();
  expect(within(week).getByRole("img", { name: /Thu, Dec 10 0$/ })).toBeVisible();
  expect(within(week).getByText("Decided").nextElementSibling).toHaveTextContent("19");

  expect(screen.getByRole("link", { name: /Senior Data Engineer.*11 submitted · 14 started · 18 invited/ })).toHaveAttribute(
    "href",
    "/app/projects/p1",
  );
  const decisions = screen.getByRole("region", { name: "Recent decisions" });
  expect(decisions).toHaveTextContent("Ines Costa marked Priya Nair as Advanced");
});

it("a new company sees how to start instead of the numbers", async () => {
  setup(
    dashboard({
      projects: { active: 0, ready: 0, draft: 0, activatedThisMonth: 0 },
      waiting: { count: 0, oldestAt: null, items: [] },
      activeProjects: [],
      decisions: [],
    }),
    referrals({ rows: [], joined: 0, invited: 0, credits: 0, earned: 0, joinedThrough: { rewarded: false } }),
  );
  expect(await screen.findByRole("heading", { level: 1, name: "Welcome to Vettora, Maya" })).toBeVisible();
  expect(screen.getByText("Create a project for the role you're hiring for.")).toBeVisible();
  expect(screen.queryByRole("link", { name: /Review/ })).toBeNull();
  expect(await screen.findByText(/You joined through a referral/)).toBeVisible();
  expect(screen.getByText("Companies you invite show up here.")).toBeVisible();
});

it("shares the referral link and lists the companies invited", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  setup(dashboard(), referrals());
  const panel = await screen.findByRole("region", { name: "Know a team that hires? Invite them to Vettora." });
  expect(within(panel).getByText(`${window.location.host}/signup?ref=abc123def0`)).toBeVisible();
  await userEvent.click(within(panel).getByRole("button", { name: "Copy link" }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/signup?ref=abc123def0`));
  expect(await within(panel).findByText("Link copied.")).toBeVisible();

  expect(within(panel).getByText("20 of 100 credits earned from referrals.")).toBeVisible();
  const list = within(panel).getByRole("list", { name: "Companies you invited" });
  expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
    "Linden Dental GroupEarned+10 credits",
    "Sandstone ClinicsSigned upFirst assessment pending",
    "hello@bakery.exampleInvitedDec 9",
  ]);
});

it("emails an invitation and shows refusals", async () => {
  const sent: unknown[] = [];
  let fail = false;
  setup(dashboard(), referrals(), (body) => {
    sent.push(body);
    return fail ? json({ error: "You've already invited friend@other.example." }, 409) : json({ sent: true }, 201);
  });
  const panel = await screen.findByRole("region", { name: "Know a team that hires? Invite them to Vettora." });
  const input = within(panel).getByLabelText("Email of someone at another company");
  await userEvent.type(input, "friend@other.example");
  await userEvent.click(within(panel).getByRole("button", { name: "Send invite" }));
  expect(await within(panel).findByText("Invitation sent to friend@other.example.")).toBeVisible();
  expect(sent).toEqual([{ email: "friend@other.example" }]);
  expect(input).toHaveValue("");

  fail = true;
  await userEvent.type(input, "friend@other.example");
  await userEvent.click(within(panel).getByRole("button", { name: "Send invite" }));
  expect(await within(panel).findByRole("alert")).toHaveTextContent("You've already invited friend@other.example.");
});

it("at the referral limit says so; with no emails left the form is off", async () => {
  setup(dashboard(), referrals({ earned: 100, emailsLeft: 0 }));
  const panel = await screen.findByRole("region", { name: "Know a team that hires? Invite them to Vettora." });
  expect(within(panel).getByText(/You've earned the maximum of 100 credits/)).toBeVisible();
  expect(within(panel).getByRole("button", { name: "Send invite" })).toBeDisabled();
});
