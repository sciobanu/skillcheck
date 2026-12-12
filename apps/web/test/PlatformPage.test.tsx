import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { renderWithTheme } from "./render";
import { theme } from "../src/theme/mantine";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { CompanyInvitation, PlatformActivity, PlatformCompany, PlatformEvent, PlatformLastWeek, PlatformUser, PlatformUserPage } from "../src/api";

afterEach(() => {
  vi.unstubAllGlobals();
  invitations = [];
  people = [];
  userCalls = [];
  autoOpen = true;
  platformMfa = "ok";
});
beforeEach(() => {
  vi.stubGlobal("confirm", vi.fn(() => true));
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const company = (over: Partial<PlatformCompany> & { id: string; name: string }): PlatformCompany => ({
  ownerEmail: null,
  createdAt: Date.UTC(2026, 10, 3),
  month: "2026-12",
  started: 0,
  cap: 25,
  invitesSent: 0,
  inviteLimit: 250,
  blocked: false,
  deleted: false,
  lastActiveAt: null,
  ...over,
});
const emptyDashboard = {
  usage: { month: "2026-12", started: 0, cap: 25, credits: 0, creditsUsed: 0, reached: false, invitesSent: 0, inviteLimit: 250 },
  projects: { active: 0, ready: 0, draft: 0, activatedThisMonth: 0 },
  inProgress: { count: 0, startedToday: 0 },
  submittedToday: 0,
  waiting: { count: 0, oldestAt: null, items: [] },
  score: { thisMonth: null, lastMonth: null },
  week: {
    days: ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"],
    submitted: [0, 0, 0, 0, 0, 0, 0],
  },
  funnel: { invited: 0, started: 0, submitted: 0, decided: 0 },
  activeProjects: [],
  decisions: [],
};
const acme = company({ id: "w1", name: "Acme", ownerEmail: "ada@example.test", started: 12, invitesSent: 40 });
const globex = company({ id: "w2", name: "Globex", ownerEmail: "gina@example.test", started: 25, invitesSent: 250 });

type Call = { method: string; url: string; body?: unknown };
const invitation = (over: Partial<CompanyInvitation> & { id: string }): CompanyInvitation => ({
  email: "jordan@brightwave.example",
  contactName: "Jordan",
  companyName: "Brightwave Retail",
  status: "pending",
  createdAt: Date.UTC(2026, 11, 10, 9),
  sentAt: Date.UTC(2026, 11, 10, 9),
  expiresAt: Date.UTC(2026, 11, 17, 9),
  acceptedAt: null,
  ...over,
});
/** The activity-log requests of the current test, in order. */
let activityCalls: URL[] = [];
/** The company invitations the stub serves, changed by the invite, resend and cancel calls. */
let invitations: CompanyInvitation[] = [];
/** The users the stub serves, changed by its block, unblock and delete calls; and the list requests made. */
let people: PlatformUser[] = [];
let userCalls: URL[] = [];
/** False to keep the sections as the page opens them (closed). */
let autoOpen = true;
let platformMfa = "ok";
const person = (over: Partial<PlatformUser> & { id: string; name: string; email: string }): PlatformUser => ({
  createdAt: Date.UTC(2026, 11, 2, 9),
  lastSeenAt: Date.UTC(2026, 11, 10, 17, 3),
  status: "active",
  twoFactor: false,
  platformAdmin: false,
  companies: [],
  ...over,
});
function usersPage(u: URL): PlatformUserPage {
  const status = u.searchParams.get("status");
  const q = (u.searchParams.get("q") ?? "").toLowerCase();
  const matching = people.filter((p) => !q || p.name.toLowerCase().includes(q) || p.email.includes(q) || p.companies.some((c) => c.name.toLowerCase().includes(q)));
  const counts = {
    all: matching.length,
    active: matching.filter((p) => p.status === "active").length,
    unverified: matching.filter((p) => p.status === "unverified").length,
    blocked: matching.filter((p) => p.status === "blocked").length,
  };
  const rows = matching.filter((p) => !status || p.status === status);
  return { rows, total: rows.length, page: 1, pageSize: 20, counts };
}

/** Days as the page shows them: the browser's locale, in UTC (weeks and activity days are UTC dates). */
const utcDay = (t: number) =>
  new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

const DAYS = ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"];
const quietWeek: PlatformLastWeek = {
  days: DAYS,
  organizations: [0, 0, 0, 0, 0, 0, 0],
  projects: [0, 0, 0, 0, 0, 0, 0],
  candidates: [0, 0, 0, 0, 0, 0, 0],
  previous: { organizations: 0, projects: 0, candidates: 0 },
};
const event = (over: Partial<PlatformEvent> & { id: string; kind: string }): PlatformEvent => ({
  at: Date.UTC(2026, 11, 10, 9),
  userName: "Rita Moss",
  userEmail: "rita@example.test",
  companyName: "Riverside Clinic",
  projectName: null,
  detail: null,
  ...over,
});
const noActivity = (): PlatformActivity => ({ rows: [], total: 0, page: 1, pageSize: 20 });

async function setup(
  companies: PlatformCompany[],
  platformAdmin = true,
  lastWeek: PlatformLastWeek = quietWeek,
  activity: (url: URL) => PlatformActivity = noActivity,
  realTransitions = false,
) {
  const calls: Call[] = [];
  activityCalls = [];
  let list = companies;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ops", email: "ops@example.test", emailVerified: true },
          workspaces: [{ id: "w0", name: "Vettora Ops", role: "owner", dpaAccepted: true }],
          currentWorkspaceId: "w0",
          platformAdmin,
          platformMfa: platformAdmin ? platformMfa : null,
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (url === "/api/projects") return json([]);
      if (url === "/api/dashboard") return json(emptyDashboard);
      if (url === "/api/usage") return json({ month: "2026-12", started: 0, cap: 25, reached: false, invitesSent: 0, inviteLimit: 250 });
      if (method === "GET" && url === "/api/platform/companies")
        return platformAdmin ? json(list) : json({ error: "Not allowed." }, 403);
      if (method === "GET" && url === "/api/platform/last-week") return json(lastWeek);
      if (method === "GET" && url.startsWith("/api/platform/activity?")) {
        const u = new URL(url, "http://x");
        activityCalls.push(u);
        return json(activity(u));
      }
      if (method === "GET" && url === "/api/platform/company-invitations") return json(invitations);
      if (method === "GET" && url.startsWith("/api/platform/users?")) {
        const u = new URL(url, "http://x");
        userCalls.push(u);
        return json(usersPage(u));
      }
      calls.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (method === "POST" && url === "/api/platform/company-invitations") {
        const b = JSON.parse(String(init!.body)) as { email: string; contactName: string; companyName: string };
        const row = invitation({ id: "ci9", ...b });
        invitations = [row, ...invitations];
        return json({ invitation: row, emailSent: true, created: true }, 201);
      }
      if (method === "POST" && url === "/api/platform/company-invitations/ci1/resend")
        return json({ invitation: invitations.find((i) => i.id === "ci1"), emailSent: true });
      const userAction = /^\/api\/platform\/users\/(\w+)\/(block|unblock)$/.exec(url);
      if (method === "POST" && userAction) {
        people = people.map((p) => (p.id === userAction[1] ? { ...p, status: userAction[2] === "block" ? ("blocked" as const) : ("active" as const) } : p));
        return json(people.find((p) => p.id === userAction[1]));
      }
      const userDelete = /^\/api\/platform\/users\/(\w+)$/.exec(url);
      if (method === "DELETE" && userDelete) {
        const gone = people.find((p) => p.id === userDelete[1])!;
        people = people.filter((p) => p !== gone);
        return json({ companiesDeleted: gone.companies.filter((c) => c.members === 1).map((c) => c.name) });
      }
      if (method === "DELETE" && url === "/api/platform/company-invitations/ci1") {
        invitations = invitations.map((i) => (i.id === "ci1" ? { ...i, status: "cancelled" as const } : i));
        return new Response(null, { status: 204 });
      }
      if (method === "POST" && url === "/api/platform/companies/w2/reset") {
        const reset = { ...globex, started: 0, invitesSent: 0 };
        list = list.map((c) => (c.id === "w2" ? reset : c));
        return json(reset);
      }
      const action = /^\/api\/platform\/companies\/(\w+)\/(block|unblock)$/.exec(url);
      if (method === "POST" && action) {
        const changed = { ...list.find((c) => c.id === action[1])!, blocked: action[2] === "block" };
        list = list.map((c) => (c.id === changed.id ? changed : c));
        return json(changed);
      }
      return json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  const page = (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/platform"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>
  );
  if (realTransitions) render(<MantineProvider theme={theme}>{page}</MantineProvider>);
  else renderWithTheme(page);
  if (platformAdmin && autoOpen) {
    // The sections below the charts start closed; open them all so each test sees its content.
    for (const name of ["Activity", "Company invitations", "Companies", "All users"]) {
      fireEvent.click(await screen.findByRole("button", { name }));
    }
  }
  return calls;
}

it("without a code in this session, shows the code screen and loads nothing of the platform", async () => {
  platformMfa = "code";
  autoOpen = false;
  await setup([acme]);
  expect(await screen.findByRole("heading", { name: "Enter your code" })).toBeVisible();
  expect(screen.queryByText("Acme")).toBeNull();
  const urls = vi.mocked(fetch).mock.calls.map((c) => String(c[0]));
  expect(urls.filter((u) => u.startsWith("/api/platform"))).toEqual([]);
});

it("lists companies", async () => {
  await setup([acme, globex]);

  expect(await screen.findByRole("heading", { name: "Platform" })).toBeVisible();
  expect(screen.getByText("What happened on Vettora lately, and every company with its usage this month.")).toBeVisible();
  const row = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(row).getByText("gina@example.test")).toBeVisible();
  expect(within(row).getByText("25 / 25")).toBeVisible();
  expect(within(row).getByText("250 / 250")).toBeVisible();
  expect(within(row).getByRole("button", { name: "Reset usage" })).toBeEnabled();
  expect(within(screen.getByText("Acme").closest("tr")!).getByText("12 / 25")).toBeVisible();
  const companies = row.closest("table")!;
  for (const h of ["Company", "Owner", "Created", "Candidates", "Emails"]) {
    expect(within(companies).getByRole("columnheader", { name: h })).toBeVisible();
  }
});

it("platform companies table shows a Status column", async () => {
  await setup([acme, { ...globex, blocked: true }, company({ id: "w3", name: "Initech", deleted: true })]);
  const table = (await screen.findByText("Acme")).closest("table")!;
  expect(within(table).getByRole("columnheader", { name: "Status" })).toBeVisible();
  expect(within(screen.getByText("Acme").closest("tr")!).getByText("Active")).toBeVisible();
  expect(within(screen.getByText("Globex").closest("tr")!).getByText("Blocked")).toBeVisible();
  expect(within(screen.getByText("Initech").closest("tr")!).getByText("Deleted")).toBeVisible();
});

it("shows last week's new organizations, projects and candidates, and no funnel", async () => {
  await setup([{ ...acme, lastActiveAt: Date.UTC(2026, 11, 8) }, globex], true, {
    days: DAYS,
    organizations: [0, 1, 0, 0, 2, 0, 1],
    projects: [3, 0, 0, 0, 0, 0, 0],
    candidates: [0, 0, 0, 0, 0, 0, 0],
    previous: { organizations: 1, projects: 5, candidates: 0 },
  });

  const card = (await screen.findByRole("heading", { name: "Last week" })).closest("section")!;
  expect(within(card).getByText("Dec 4 – Dec 10, across all companies. Hover a bar for that day.")).toBeVisible();
  const orgs = within(card).getByRole("figure", { name: /^New organizations: 4 in the last 7 days, \+3 vs the 7 days before/ });
  expect(orgs).toHaveAccessibleName(expect.stringContaining("Sat, Dec 5 1"));
  // Hovering a day's column shows that day's figure (the first "T" is the Tuesday).
  await userEvent.hover(within(orgs).getAllByText("T")[0]!);
  const tip = await screen.findByText("Tue, Dec 8: 2 organizations signed up");
  await waitFor(() => expect(tip).toBeVisible());
  expect(within(card).getByRole("figure", { name: /^New projects: 3 in the last 7 days, −2 vs the 7 days before/ })).toBeVisible();
  expect(within(card).getByRole("figure", { name: /^New candidates: 0 in the last 7 days, \+0/ })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Funnel by sign-up week" })).toBeNull();

  // The companies come last and show the last active day.
  const companies = screen.getByText("Acme").closest("table")!;
  expect(card.compareDocumentPosition(companies) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(companies).getByRole("columnheader", { name: "Last active" })).toBeVisible();
  expect(within(screen.getByText("Acme").closest("tr")!).getByText(utcDay(Date.UTC(2026, 11, 8)))).toBeVisible();
});

it("shows the activity log as sentences, naming projects and never candidates", async () => {
  await setup([acme], true, quietWeek, () => ({
    rows: [
      event({ id: "e1", kind: "evaluation.decided", projectName: "Night Nurse", detail: "advance" }),
      event({ id: "e2", kind: "project.status", projectName: "Night Nurse", detail: "suspend" }),
      event({ id: "e3", kind: "member.invited", detail: "admin" }),
      event({ id: "e4", kind: "candidate.invited", projectName: null }),
      event({ id: "e5", kind: "account.signed_up", userName: null, userEmail: null }),
      event({ id: "e6", kind: "platform.blocked", userName: "Ops", userEmail: "ops@example.test", companyName: "Globex" }),
      event({ id: "e7", kind: "project.created", projectName: null }),
      event({ id: "e8", kind: "member.left" }),
    ],
    total: 46,
    page: 1,
    pageSize: 20,
  }));

  const table = (await screen.findByText("Marked a candidate in", { exact: false })).closest("table")!;
  expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["When", "Person", "Company", "Type", "Activity"]);
  const rows = within(table).getAllByRole("row").slice(1);
  expect(rows[0]).toHaveTextContent("Marked a candidate in Night Nurse as Advance");
  expect(rows[0]).toHaveTextContent("Rita Moss");
  expect(rows[0]).toHaveTextContent("rita@example.test");
  expect(rows[0]).toHaveTextContent("Riverside Clinic");
  expect(within(rows[0]!).getByText("Evaluation")).toBeVisible();
  expect(rows[1]).toHaveTextContent("Suspended project Night Nurse");
  expect(rows[2]).toHaveTextContent("Invited a new Admin");
  expect(rows[3]).toHaveTextContent("Invited a candidate to a project");
  // A row with no known person shows a dash.
  expect(within(rows[4]!).getAllByRole("cell")[1]).toHaveTextContent("—");
  expect(rows[5]).toHaveTextContent("Blocked the company");
  expect(within(rows[5]!).getByText("Globex")).toBeVisible();
  // A project whose name is unknown (rows backfilled from before the log).
  expect(rows[6]).toHaveTextContent(/^.*Created a project$/);
  expect(rows[7]).toHaveTextContent("Left the company");
  expect(screen.getByRole("navigation", { name: "Pages of activity" })).toHaveTextContent("1–8 of 46");
  expect(screen.getByRole("button", { name: "Page 3" })).toBeVisible();
});

it("activity filters by type and search, and pages", async () => {
  const user = userEvent.setup();
  await setup([acme], true, quietWeek, (u) => ({
    rows: [event({ id: `p${u.searchParams.get("page")}`, kind: "account.signed_in" })],
    total: 30,
    page: Number(u.searchParams.get("page")),
    pageSize: 20,
  }));
  await screen.findByRole("navigation", { name: "Pages of activity" });
  expect(activityCalls.at(-1)!.search).toBe("?page=1");

  await user.click(screen.getByRole("button", { name: "Page 2" }));
  await vi.waitFor(() => expect(activityCalls.at(-1)!.searchParams.get("page")).toBe("2"));

  // A type goes back to page 1.
  const types = screen.getByRole("group", { name: "Activity type" });
  await user.click(within(types).getByRole("button", { name: "Project" }));
  expect(within(types).getByRole("button", { name: "Project" })).toHaveAttribute("aria-pressed", "true");
  await vi.waitFor(() => expect(activityCalls.at(-1)!.search).toBe("?page=1&type=project"));

  await user.type(screen.getByRole("searchbox", { name: "Search activity" }), "rita");
  await vi.waitFor(() => expect(activityCalls.at(-1)!.search).toBe("?page=1&type=project&q=rita"));
});

it("search filters", async () => {
  await setup([acme, globex]);
  await screen.findByText("Acme");
  const search = screen.getByRole("searchbox", { name: "Search companies" });

  await userEvent.type(search, "glob");
  expect(screen.queryByText("Acme")).toBeNull();
  expect(screen.getByText("Globex")).toBeVisible();

  await userEvent.clear(search);
  await userEvent.type(search, "ADA@");
  expect(screen.getByText("Acme")).toBeVisible();
  expect(screen.queryByText("Globex")).toBeNull();
});

it("reset asks, calls the API and shows the status", async () => {
  const calls = await setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Reset usage" }));

  expect(confirm).toHaveBeenCalledWith(
    "Reset Globex's counts for December 2026? Candidates started and invitation emails go back to 0.",
  );
  expect(await screen.findByText("Globex's counts were reset.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/reset" }]);
  expect(await within(screen.getByText("Globex").closest("tr")!).findByText("0 / 25")).toBeVisible();
});

it("reset does nothing when not confirmed", async () => {
  vi.stubGlobal("confirm", vi.fn(() => false));
  const calls = await setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Reset usage" }));

  expect(calls).toEqual([]);
});

it("a company admin who opens the page by URL is sent to the app", async () => {
  await setup([acme], false);

  // The app's home: the dashboard (a brand-new company sees the welcome).
  expect(await screen.findByRole("heading", { name: "Welcome to Vettora, Ops" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Platform" })).toBeNull();
  expect(screen.queryByText("Not allowed.")).toBeNull();
});

it("a blocked company shows a Blocked chip and an Unblock button", async () => {
  await setup([acme, { ...globex, blocked: true }]);
  const blocked = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(blocked).getByText("Blocked")).toBeVisible();
  expect(within(blocked).getByRole("button", { name: "Unblock company" })).toBeEnabled();
  expect(within(blocked).queryByRole("button", { name: "Block company" })).toBeNull();
  const active = screen.getByText("Acme").closest("tr")!;
  expect(within(active).queryByText("Blocked")).toBeNull();
  expect(within(active).getByRole("button", { name: "Block company" })).toBeEnabled();
});

it("a deleted company shows a Deleted chip and can't be blocked", async () => {
  await setup([acme, { ...globex, ownerEmail: null, deleted: true }]);
  const deleted = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(deleted).getByText("Deleted")).toBeVisible();
  expect(within(deleted).queryByRole("button", { name: "Reset usage" })).toBeNull();
  expect(within(deleted).queryByRole("button", { name: "Block company" })).toBeNull();
  expect(within(deleted).queryByRole("button", { name: "Unblock company" })).toBeNull();
  expect(within(screen.getByText("Acme").closest("tr")!).queryByText("Deleted")).toBeNull();
});

it("block asks for confirmation in a dialog, then blocks", async () => {
  const calls = await setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Block company" }));
  const dlg = await screen.findByRole("dialog", { name: "Block Globex?" });
  await waitFor(() => expect(within(dlg).getByText(/No member of Globex can use it while it is blocked/)).toBeVisible());
  expect(calls).toEqual([]);

  // Cancel changes nothing.
  await userEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls).toEqual([]);

  await userEvent.click(within(row).getByRole("button", { name: "Block company" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Block Globex?" })).getByRole("button", { name: "Block" }));

  expect(await screen.findByText("Globex is blocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/block" }]);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(await within(screen.getByText("Globex").closest("tr")!).findByText("Blocked")).toBeVisible();
});

it("unblock calls the API right away", async () => {
  const calls = await setup([acme, { ...globex, blocked: true }]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Unblock company" }));

  expect(await screen.findByText("Globex is unblocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/unblock" }]);
  expect(await within(screen.getByText("Globex").closest("tr")!).findByRole("button", { name: "Block company" })).toBeVisible();
});

it("invites a company from the dialog and lists it", async () => {
  const user = userEvent.setup();
  const calls = await setup([acme]);
  expect(await screen.findByText("No company invited yet.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Invite a company" }));
  const dialog = await screen.findByRole("dialog", { name: "Invite a company" });
  await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));
  expect(within(dialog).getByText("Enter the company's name.")).toBeVisible();
  await user.type(within(dialog).getByLabelText("Company name"), "Brightwave Retail");
  await user.type(within(dialog).getByLabelText("Contact's first name (optional)"), "Jordan");
  await user.type(within(dialog).getByLabelText("Contact's email"), "jordan@brightwave.example");
  await user.click(within(dialog).getByRole("button", { name: "Send invitation" }));

  expect(await screen.findByText("Invitation sent to jordan@brightwave.example.")).toBeVisible();
  expect(calls).toContainEqual({
    method: "POST",
    url: "/api/platform/company-invitations",
    body: { companyName: "Brightwave Retail", contactName: "Jordan", email: "jordan@brightwave.example" },
  });
  const table = await screen.findByRole("table", { name: "Company invitations" });
  expect(within(table).getByText("Brightwave Retail")).toBeVisible();
  expect(within(table).getByText("Invited")).toBeVisible();
});

it("lists invitations with their status; open ones can be resent or cancelled", async () => {
  const user = userEvent.setup();
  invitations = [
    invitation({ id: "ci1" }),
    invitation({ id: "ci2", email: "lea@leaco.example", contactName: "", companyName: "Lea Co", status: "joined", acceptedAt: Date.UTC(2026, 11, 11, 9) }),
  ];
  const calls = await setup([acme]);
  const table = await screen.findByRole("table", { name: "Company invitations" });
  const lea = within(table).getByText("Lea Co").closest("tr")!;
  expect(lea).toHaveTextContent("Joined");
  expect(within(lea).queryByRole("button")).toBeNull();

  await user.click(within(table).getByRole("button", { name: "Resend the invitation to Brightwave Retail" }));
  expect(await screen.findByText("Invitation sent to jordan@brightwave.example.")).toBeVisible();
  await user.click(within(table).getByRole("button", { name: "Cancel the invitation to Brightwave Retail" }));
  const confirm = await screen.findByRole("dialog");
  expect(confirm).toHaveTextContent("Cancel the invitation to Brightwave Retail? The link stops working.");
  await user.click(within(confirm).getByRole("button", { name: "Cancel invitation" }));
  expect(await screen.findByText("The invitation to Brightwave Retail is cancelled.")).toBeVisible();
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    "POST /api/platform/company-invitations/ci1/resend",
    "DELETE /api/platform/company-invitations/ci1",
  ]);
  expect(await within(table).findByText("Cancelled")).toBeVisible();
});

it("the activity log names an invited company and a sign-up through an invitation", async () => {
  await setup([acme], true, quietWeek, () => ({
    rows: [
      event({ id: "e1", kind: "platform.company_invited", detail: "Brightwave Retail", userName: "Ops", companyName: null }),
      event({ id: "e2", kind: "account.signed_up", detail: "invited" }),
    ],
    total: 2,
    page: 1,
    pageSize: 20,
  }));
  expect(await screen.findByText((_, el) => el?.textContent === "Invited Brightwave Retail to create an organization")).toBeVisible();
  expect(screen.getByText("Signed up through an invitation and created the company")).toBeVisible();
});

const maya = person({
  id: "u2",
  name: "Maya Lind",
  email: "maya@northwind.example",
  companies: [
    { id: "w5", name: "Harbor & Pine", role: "member", members: 2 },
    { id: "w6", name: "Northwind Hiring", role: "owner", members: 1 },
  ],
});
const claire = person({
  id: "u3",
  name: "Claire Dubois",
  email: "claire@foxglove.example",
  status: "blocked",
  companies: [{ id: "w7", name: "Foxglove Staffing", role: "owner", members: 3 }],
});
const jordan = person({ id: "u4", name: "Jordan Reyes", email: "jordan@brightwave.example", status: "unverified", lastSeenAt: null });
const opsUser = person({ id: "u1", name: "Ops", email: "ops@example.test", platformAdmin: true });

it("the sections below the charts start closed, each with a summary, and open on click", async () => {
  autoOpen = false;
  people = [opsUser, maya, claire, jordan];
  invitations = [invitation({ id: "ci1" }), invitation({ id: "ci2", companyName: "Lea Co", status: "joined", acceptedAt: Date.UTC(2026, 11, 11) })];
  await setup([acme, { ...globex, blocked: true }], true, quietWeek, () => ({ rows: [event({ id: "e1", kind: "account.signed_in" })], total: 214, page: 1, pageSize: 20 }));

  const users = await screen.findByRole("button", { name: "All users" });
  expect(users).toHaveAttribute("aria-expanded", "false");
  await vi.waitFor(() => expect(users).toHaveAccessibleDescription("4 users · 1 email not verified · 1 blocked"));
  expect(screen.getByRole("button", { name: "Companies" })).toHaveAccessibleDescription("2 companies · 1 blocked");
  expect(screen.getByRole("button", { name: "Company invitations" })).toHaveAccessibleDescription("1 open · 1 joined");
  expect(screen.getByRole("button", { name: "Activity" })).toHaveAccessibleDescription(/^214 events · latest /);
  // The charts stay open; the tables are hidden.
  expect(screen.getByRole("heading", { name: "Last week" })).toBeVisible();
  expect(screen.queryByRole("table", { name: "All users" })).toBeNull();

  await userEvent.setup().click(users);
  expect(users).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(screen.getByRole("table", { name: "All users" })).toBeVisible());
});

it("all users: lists people with their companies and status, filters and searches", async () => {
  people = [opsUser, maya, claire, jordan];
  const user = userEvent.setup();
  await setup([acme]);
  const table = await screen.findByRole("table", { name: "All users" });
  const row = within(table).getByText("Maya Lind").closest("tr")!;
  expect(row).toHaveTextContent("maya@northwind.example");
  expect(row).toHaveTextContent("Harbor & Pine · Member");
  expect(row).toHaveTextContent("Northwind Hiring · Owner");
  // A long company name wraps inside its badge instead of being cut off with an ellipsis.
  const pill = within(row).getByText("Northwind Hiring · Owner");
  expect(pill).toHaveStyle({ whiteSpace: "normal" });
  expect(pill.parentElement).toHaveStyle({ height: "auto" });
  expect(row).toHaveTextContent("Active");
  expect(within(table).getByText("Jordan Reyes").closest("tr")).toHaveTextContent("Email not verified");
  // The platform admin's own row has no actions.
  const mine = within(table).getByText("Ops").closest("tr")!;
  expect(mine).toHaveTextContent("Platform admin");
  expect(within(mine).queryByRole("button")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Blocked 1" }));
  await vi.waitFor(() => expect(userCalls.at(-1)!.searchParams.get("status")).toBe("blocked"));
  expect(await within(table).findByText("Claire Dubois")).toBeVisible();
  expect(within(table).queryByText("Maya Lind")).toBeNull();

  await user.click(screen.getByRole("button", { name: "All 4" }));
  await user.type(screen.getByRole("searchbox", { name: "Search users" }), "harbor");
  await vi.waitFor(() => expect(userCalls.at(-1)!.searchParams.get("q")).toBe("harbor"), { timeout: 2000 });
});

it("all users: block asks first and uses the lock; unblock is immediate", async () => {
  people = [opsUser, maya, claire];
  const user = userEvent.setup();
  const calls = await setup([acme]);
  const table = await screen.findByRole("table", { name: "All users" });

  await user.click(within(within(table).getByText("Maya Lind").closest("tr")!).getByRole("button", { name: "Block user" }));
  const dialog = await screen.findByRole("dialog", { name: "Block Maya Lind?" });
  expect(dialog).toHaveTextContent("signed out everywhere");
  await user.click(within(dialog).getByRole("button", { name: "Block" }));
  expect(await screen.findByText("Maya Lind is blocked.")).toBeVisible();
  expect(await within(within(table).getByText("Maya Lind").closest("tr")!).findByRole("button", { name: "Unblock user" })).toBeVisible();

  await user.click(within(within(table).getByText("Claire Dubois").closest("tr")!).getByRole("button", { name: "Unblock user" }));
  expect(await screen.findByText("Claire Dubois is unblocked.")).toBeVisible();
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(["POST /api/platform/users/u2/block", "POST /api/platform/users/u3/unblock"]);
});

it("all users: delete lists the companies, needs the typed email, and says which company went with them", async () => {
  people = [opsUser, maya];
  const user = userEvent.setup();
  const calls = await setup([acme]);
  const table = await screen.findByRole("table", { name: "All users" });
  await user.click(within(within(table).getByText("Maya Lind").closest("tr")!).getByRole("button", { name: "Delete user" }));

  const dialog = await screen.findByRole("dialog", { name: "Delete Maya Lind?" });
  expect(dialog).toHaveTextContent("Harbor & Pine (Member)");
  expect(dialog).toHaveTextContent("Northwind Hiring (Owner) — deleted with them, as its only member");
  const suffix = within(dialog).getByText("— deleted with them, as its only member");
  expect(suffix.parentElement).toHaveStyle({ whiteSpace: "normal" });
  expect(dialog).toHaveTextContent(
    'Northwind Hiring is deleted with all its candidates and results. In the other companies, candidates, results and decisions stay; decisions they made show "Deleted user". This can\'t be undone.',
  );
  const del = within(dialog).getByRole("button", { name: "Delete user" });
  expect(del).toBeDisabled();
  await user.type(within(dialog).getByLabelText("Type the email to confirm"), "Maya@Northwind.example");
  await user.click(del);

  expect(await screen.findByText("Maya Lind's account is deleted, with Northwind Hiring.")).toBeVisible();
  expect(calls).toContainEqual({ method: "DELETE", url: "/api/platform/users/u2", body: { confirmEmail: "Maya@Northwind.example" } });
  await vi.waitFor(() => expect(within(table).queryByText("Maya Lind")).toBeNull());
});

it("all users: the only owner of a company with other members must hand it over first", async () => {
  people = [opsUser, claire];
  const user = userEvent.setup();
  await setup([acme]);
  const table = await screen.findByRole("table", { name: "All users" });
  await user.click(within(table).getByRole("button", { name: "Delete user" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete Claire Dubois?" });
  expect(dialog).toHaveTextContent("Claire Dubois is the owner of Foxglove Staffing, which has other members. Make another member the owner first.");
  expect(within(dialog).queryByRole("button", { name: "Delete user" })).toBeNull();
});

it("the activity log says what the platform admin did to a user, naming no one", async () => {
  await setup([acme], true, quietWeek, () => ({
    rows: [
      event({ id: "e1", kind: "platform.user_blocked", userName: "Ops", companyName: null }),
      event({ id: "e2", kind: "platform.user_unblocked", userName: "Ops", companyName: null }),
      event({ id: "e3", kind: "platform.user_deleted", userName: "Ops", companyName: null }),
    ],
    total: 3,
    page: 1,
    pageSize: 20,
  }));
  expect(await screen.findByText("Blocked a user")).toBeVisible();
  expect(screen.getByText("Unblocked a user")).toBeVisible();
  expect(screen.getByText("Deleted a user")).toBeVisible();
});

it("companies use the lock to block and the open lock to unblock", async () => {
  await setup([acme, { ...globex, blocked: true }]);
  const rowOf = (name: string) => screen.getAllByText(name).map((el) => el.closest("tr")!).find((tr) => tr?.closest("table")?.getAttribute("data-testid") === "companies-table")!;
  await screen.findByRole("button", { name: "Block company" });
  expect(rowOf("Acme").querySelector("svg.lucide-lock")).not.toBeNull();
  expect(rowOf("Globex").querySelector("svg.lucide-lock-keyhole-open")).not.toBeNull();
});

it("the block dialog keeps the company's name while it animates closed", async () => {
  // Real transitions (the shared render turns them off), so the dialog is still on screen just after Cancel.
  await setup([acme, globex], true, quietWeek, noActivity, true);
  const row = (await screen.findByText("Globex")).closest("tr")!;
  await userEvent.click(within(row).getByRole("button", { name: "Block company" }));
  const dlg = await screen.findByRole("dialog", { name: "Block Globex?" });
  await userEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
  // Still closing: the title has not lost the name.
  expect(screen.queryByText("Block ?")).toBeNull();
  expect(screen.getByText("Block Globex?")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("all users: the block and reset dialogs keep the person's name while they animate closed", async () => {
  // Real transitions (the shared render turns them off), so each dialog is still on screen just after Cancel.
  people = [opsUser, { ...maya, twoFactor: true }];
  const user = userEvent.setup();
  await setup([acme], true, quietWeek, noActivity, true);
  const table = await screen.findByRole("table", { name: "All users" });
  const row = within(table).getByText("Maya Lind").closest("tr")!;

  await user.click(within(row).getByRole("button", { name: "Block user" }));
  const block = await screen.findByRole("dialog", { name: "Block Maya Lind?" });
  await user.click(within(block).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Block ?")).toBeNull();
  expect(screen.getByText("Block Maya Lind?")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.click(within(row).getByRole("button", { name: "Reset 2FA" }));
  const reset = await screen.findByRole("dialog", { name: "Reset Maya Lind's 2FA?" });
  await user.click(within(reset).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByText("Reset 's 2FA?")).toBeNull();
  expect(screen.getByText("Reset Maya Lind's 2FA?")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});
