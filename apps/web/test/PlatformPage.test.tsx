import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { CompanyInvitation, PlatformActivity, PlatformCompany, PlatformEvent, PlatformLastWeek } from "../src/api";

afterEach(() => {
  vi.unstubAllGlobals();
  invitations = [];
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

function setup(
  companies: PlatformCompany[],
  platformAdmin = true,
  lastWeek: PlatformLastWeek = quietWeek,
  activity: (url: URL) => PlatformActivity = noActivity,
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
          blockedOwned: [],
        });
      if (url === "/api/projects") return json([]);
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
      calls.push({ method, url, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
      if (method === "POST" && url === "/api/platform/company-invitations") {
        const b = JSON.parse(String(init!.body)) as { email: string; contactName: string; companyName: string };
        const row = invitation({ id: "ci9", ...b });
        invitations = [row, ...invitations];
        return json({ invitation: row, emailSent: true, created: true }, 201);
      }
      if (method === "POST" && url === "/api/platform/company-invitations/ci1/resend")
        return json({ invitation: invitations.find((i) => i.id === "ci1"), emailSent: true });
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
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/platform"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

it("lists companies", async () => {
  setup([acme, globex]);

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
  setup([acme, { ...globex, blocked: true }, company({ id: "w3", name: "Initech", deleted: true })]);
  const table = (await screen.findByText("Acme")).closest("table")!;
  expect(within(table).getByRole("columnheader", { name: "Status" })).toBeVisible();
  expect(within(screen.getByText("Acme").closest("tr")!).getByText("Active")).toBeVisible();
  expect(within(screen.getByText("Globex").closest("tr")!).getByText("Blocked")).toBeVisible();
  expect(within(screen.getByText("Initech").closest("tr")!).getByText("Deleted")).toBeVisible();
});

it("shows last week's new organizations, projects and candidates, and no funnel", async () => {
  setup([{ ...acme, lastActiveAt: Date.UTC(2026, 11, 8) }, globex], true, {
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
  expect(within(orgs).getByTitle("Tue, Dec 8: 2 organizations signed up")).toBeInTheDocument();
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
  setup([acme], true, quietWeek, () => ({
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
  setup([acme], true, quietWeek, (u) => ({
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
  setup([acme, globex]);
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
  const calls = setup([acme, globex]);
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
  const calls = setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Reset usage" }));

  expect(calls).toEqual([]);
});

it("a company admin who opens the page by URL is sent to the app", async () => {
  setup([acme], false);

  expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Platform" })).toBeNull();
  expect(screen.queryByText("Not allowed.")).toBeNull();
});

it("a blocked company shows a Blocked chip and an Unblock button", async () => {
  setup([acme, { ...globex, blocked: true }]);
  const blocked = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(blocked).getByText("Blocked")).toBeVisible();
  expect(within(blocked).getByRole("button", { name: "Unblock company" })).toBeEnabled();
  expect(within(blocked).queryByRole("button", { name: "Block company" })).toBeNull();
  const active = screen.getByText("Acme").closest("tr")!;
  expect(within(active).queryByText("Blocked")).toBeNull();
  expect(within(active).getByRole("button", { name: "Block company" })).toBeEnabled();
});

it("a deleted company shows a Deleted chip and can't be blocked", async () => {
  setup([acme, { ...globex, ownerEmail: null, deleted: true }]);
  const deleted = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(deleted).getByText("Deleted")).toBeVisible();
  expect(within(deleted).queryByRole("button", { name: "Reset usage" })).toBeNull();
  expect(within(deleted).queryByRole("button", { name: "Block company" })).toBeNull();
  expect(within(deleted).queryByRole("button", { name: "Unblock company" })).toBeNull();
  expect(within(screen.getByText("Acme").closest("tr")!).queryByText("Deleted")).toBeNull();
});

it("block asks for confirmation in a dialog, then blocks", async () => {
  const calls = setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Block company" }));
  const dlg = screen.getByRole("dialog", { name: "Block Globex?" });
  expect(within(dlg).getByText(/No member of Globex can use it while it is blocked/)).toBeVisible();
  expect(calls).toEqual([]);

  // Cancel changes nothing.
  await userEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls).toEqual([]);

  await userEvent.click(within(row).getByRole("button", { name: "Block company" }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "Block Globex?" })).getByRole("button", { name: "Block" }));

  expect(await screen.findByText("Globex is blocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/block" }]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await within(screen.getByText("Globex").closest("tr")!).findByText("Blocked")).toBeVisible();
});

it("unblock calls the API right away", async () => {
  const calls = setup([acme, { ...globex, blocked: true }]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Unblock company" }));

  expect(await screen.findByText("Globex is unblocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/unblock" }]);
  expect(await within(screen.getByText("Globex").closest("tr")!).findByRole("button", { name: "Block company" })).toBeVisible();
});

it("invites a company from the dialog and lists it", async () => {
  const user = userEvent.setup();
  const calls = setup([acme]);
  expect(await screen.findByText("No company invited yet.")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Invite a company" }));
  const dialog = screen.getByRole("dialog", { name: "Invite a company" });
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
  const calls = setup([acme]);
  const table = await screen.findByRole("table", { name: "Company invitations" });
  const lea = within(table).getByText("Lea Co").closest("tr")!;
  expect(lea).toHaveTextContent("Joined");
  expect(within(lea).queryByRole("button")).toBeNull();

  await user.click(within(table).getByRole("button", { name: "Resend the invitation to Brightwave Retail" }));
  expect(await screen.findByText("Invitation sent to jordan@brightwave.example.")).toBeVisible();
  await user.click(within(table).getByRole("button", { name: "Cancel the invitation to Brightwave Retail" }));
  const confirm = screen.getByRole("dialog");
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
  setup([acme], true, quietWeek, () => ({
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
