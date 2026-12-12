import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { chooseOption, renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { CandidateView, InvitationView, ProjectSummary, Usage } from "../src/api";

const { createObjectURL, revokeObjectURL } = URL;
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = revokeObjectURL;
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const invitation = (over: Partial<InvitationView> & { id: string; projectId: string; projectName: string }): InvitationView => ({
  opensAt: null,
  coordinator: null,
  state: "invited",
  sentAt: 1,
  expiresAt: 2,
  attempts: 0,
  retakesLeft: 1,
  score: null,
  submittedAt: null,
  decision: null,
  ...over,
});
const candidate = (over: Partial<CandidateView> & { id: string; name: string; email: string }): CandidateView => ({
  extraTime: 0,
  createdAt: 1,
  invitations: [],
  ...over,
});
const project = (over: Partial<ProjectSummary> & { id: string; name: string }): ProjectSummary => ({
  description: "",
  status: "active",
  statusChangedAt: 1,
  deletedAt: null,
  candidateCount: 0,
  lastChangeAt: 1,
  createdAt: 1,
  assessment: { title: "T", sectionCount: 1, questionCount: 1, fileQuestionCount: 1, points: 1, totalTimeMinutes: 10, pooled: false },
  ...over,
});
const usage = (over: Partial<Usage> = {}): Usage => ({
  month: "2026-12",
  started: 3,
  cap: 25,
  reached: false,
  credits: 0,
  creditsUsed: 0,
  invitesSent: 0,
  inviteLimit: 100,
  ...over,
});

let listCalls = 0;
type Call = { method: string; url: string; body?: unknown };

function setup(opts: {
  candidates: CandidateView[];
  projects?: ProjectSummary[];
  usage?: Usage;
  respond?: (call: Call) => Response | undefined;
}) {
  const calls: Call[] = [];
  listCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", role: "owner", dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (method === "GET" && url === "/api/usage") return json(opts.usage ?? usage());
      if (method === "GET" && url === "/api/candidates") {
        listCalls++;
        return json(opts.candidates);
      }
      if (method === "GET" && url === "/api/projects") return json(opts.projects ?? []);
      if (method === "GET" && url === "/api/members")
        return json([{ userId: "u1", name: "Ada Owner", email: "ada@example.com", role: "owner", joinedAt: 1, emailConfirmed: true }]);
      const call: Call = { method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      return opts.respond?.(call) ?? json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/candidates"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const ana = candidate({
  id: "c1",
  name: "Ana Popescu",
  email: "ana@example.test",
  extraTime: 25,
  invitations: [
    invitation({ id: "i1", projectId: "p1", projectName: "Backend round" }),
    invitation({ id: "i2", projectId: "p2", projectName: "Sales round", state: "not_sent" }),
    invitation({ id: "i3", projectId: "p3", projectName: "Old round", state: "expired" }),
  ],
});
const bob = candidate({ id: "c2", name: "Bob Ionescu", email: "bob@example.test" });
const cara = candidate({
  id: "c4",
  name: "Cara Dinu",
  email: "cara@example.test",
  invitations: [
    invitation({ id: "i7", projectId: "p1", projectName: "Backend round" }),
    invitation({ id: "i8", projectId: "p3", projectName: "Old round", state: "expired" }),
  ],
});
const eve = candidate({
  id: "c5",
  name: "Eve Marin",
  email: "eve@example.test",
  invitations: [
    invitation({ id: "i9", projectId: "p1", projectName: "Backend round", state: "submitted", attempts: 1, retakesLeft: 0, decision: "advance" }),
  ],
});

const rowOf = (name: string) => screen.getByText(name).closest("tr")!;
const openRowMenu = async (name: string) => userEvent.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
const menuItems = () => [...screen.getByRole("menu").querySelectorAll("[role^=menuitem]")].map((i) => i.textContent);

it("lists candidates with their invitations and the usage line", async () => {
  setup({ candidates: [ana, bob] });

  expect(await screen.findByText("3 of 25 candidates started in December")).toBeVisible();
  const row = rowOf("Ana Popescu");
  expect(within(row).getByText("AP")).toBeVisible();
  expect(within(row).getByText("ana@example.test")).toBeVisible();
  expect(within(row).getByText("+25%")).toBeVisible();
  expect(within(row).getByTestId("status")).toHaveAttribute("data-status", "expired");
  expect(within(row).getByTestId("status")).toHaveTextContent("Expired");
  expect(within(row).getByText("Backend round")).toBeVisible();
  expect(within(row).getByText("Sales round · Not sent")).toBeVisible();
  expect(within(row).getByText("Old round · Expired")).toBeVisible();
  expect(within(rowOf("Bob Ionescu")).getByTestId("status")).toHaveAttribute("data-status", "not_invited");
  expect(within(rowOf("Bob Ionescu")).getByTestId("status")).toHaveTextContent("Not invited");
  expect(within(rowOf("Bob Ionescu")).getByText("—")).toBeVisible();
  expect(screen.queryByText(/free limit/)).toBeNull();
});

it("the header has Download CSV, New candidate and a More menu with Delete by email…", async () => {
  setup({ candidates: [ana] });
  await screen.findByText("Ana Popescu");
  expect(screen.getByRole("button", { name: "Download CSV" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "New candidate" })).toBeEnabled();
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  expect(menuItems()).toEqual(["Delete by email…"]);
});

it("there is no Import CSV", async () => {
  setup({ candidates: [ana] });
  await screen.findByText("Ana Popescu");
  expect(screen.queryByRole("button", { name: /import/i })).toBeNull();
  expect(screen.queryByText(/import/i)).toBeNull();
});

it("shows the empty state", async () => {
  setup({ candidates: [] });
  expect(await screen.findByText("No candidates yet. Add one, then invite them to a project.")).toBeVisible();
});

it("shows the limit notice when the cap is reached", async () => {
  setup({ candidates: [bob], usage: usage({ month: "2026-12", started: 25, reached: true }) });
  expect(
    await screen.findByText(
      "This month's free limit of 25 candidates is reached. Invited candidates can't start until 1 January; anyone who already started can finish.",
    ),
  ).toBeVisible();
  expect(await screen.findByRole("alert")).toHaveTextContent("This month's free limit of 25 candidates is reached.");
});

it("search filters by name and email", async () => {
  setup({ candidates: [ana, bob] });
  await screen.findByText("Ana Popescu");
  const search = screen.getByRole("searchbox", { name: "Search candidates" });

  await userEvent.type(search, "ionescu");
  expect(screen.queryByText("Ana Popescu")).toBeNull();
  expect(screen.getByText("Bob Ionescu")).toBeVisible();

  await userEvent.clear(search);
  await userEvent.type(search, "ANA@example");
  expect(screen.getByText("Ana Popescu")).toBeVisible();
  expect(screen.queryByText("Bob Ionescu")).toBeNull();
});

it("the status filter is a menu button and filters rows", async () => {
  setup({ candidates: [ana, bob, cara, eve] });
  await screen.findByText("Ana Popescu");

  await userEvent.click(screen.getByRole("button", { name: "Status: All" }));
  expect(menuItems()).toEqual([
    "All4",
    "Not invited1",
    "Invited0",
    "Waiting for start0",
    "In progress0",
    "Expired2",
    "To review0",
    "Advanced1",
    "On hold0",
    "Rejected0",
  ]);
  expect(screen.getAllByRole("menuitemradio")[0]).toHaveAttribute("aria-checked", "true");

  await userEvent.click(screen.getByRole("menuitemradio", { name: /^Not invited/ }));
  expect(screen.getByRole("button", { name: "Status: Not invited" })).toBeVisible();
  expect(screen.getByText("Bob Ionescu")).toBeVisible();
  expect(screen.queryByText("Ana Popescu")).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Status: Not invited" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: /^Expired/ }));
  expect(screen.getByText("Ana Popescu")).toBeVisible();
  expect(screen.getByText("Cara Dinu")).toBeVisible();
  expect(screen.queryByText("Bob Ionescu")).toBeNull();

  await userEvent.type(screen.getByRole("searchbox", { name: "Search candidates" }), "cara");
  expect(screen.queryByText("Ana Popescu")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Status: Expired" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: /^All/ }));
  expect(screen.getByRole("button", { name: "Status: All" })).toBeVisible();
  expect(screen.getByText("Cara Dinu")).toBeVisible();
});

it("the status filter shows an Invited choice", async () => {
  const dan = candidate({
    id: "c6",
    name: "Dan Radu",
    email: "dan@example.test",
    invitations: [invitation({ id: "i10", projectId: "p1", projectName: "Backend round" })],
  });
  setup({ candidates: [ana, bob, dan] });
  await screen.findByText("Dan Radu");
  await userEvent.click(screen.getByRole("button", { name: "Status: All" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: /^Invited/ }));
  expect(screen.getByRole("button", { name: "Status: Invited" })).toBeVisible();
  expect(screen.getByText("Dan Radu")).toBeVisible();
  expect(screen.queryByText("Ana Popescu")).toBeNull();
  expect(screen.queryByText("Bob Ionescu")).toBeNull();
});

const SAFARI =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";
const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** A browser with ClipboardItem and the given user agent. Safari needs the promised item, written within the click. */
function stubClipboardItem(userAgent = SAFARI) {
  const items: Record<string, Promise<Blob>>[] = [];
  class FakeClipboardItem {
    constructor(readonly data: Record<string, Promise<Blob>>) {
      items.push(data);
    }
  }
  vi.stubGlobal("ClipboardItem", FakeClipboardItem);
  const write = vi.fn(async (list: FakeClipboardItem[]) => {
    await list[0]!.data["text/plain"];
  });
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, userAgent, clipboard: { write, writeText } });
  const copied = async () => {
    const blob = await items.at(-1)!["text/plain"]!;
    return new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result as string);
      r.readAsText(blob);
    });
  };
  return { write, writeText, copied };
}

it("copy invitation link copies the link and says so", async () => {
  const { write, writeText, copied } = stubClipboardItem();
  setup({
    candidates: [cara],
    respond: (c) => (c.url === "/api/invitations/i7/link" ? json({ url: "https://app.example.test/take/abc" }) : undefined),
  });

  await userEvent.click(await screen.findByRole("button", { name: "Copy invitation link" }));

  const toast = (await screen.findByText("Invitation link copied")).closest("[role=status]");
  expect(toast).toHaveAttribute("data-shown", "true");
  expect(toast).toHaveAttribute("aria-live", "polite");
  expect(write).toHaveBeenCalledOnce();
  expect(await copied()).toBe("https://app.example.test/take/abc");
  expect(writeText).not.toHaveBeenCalled();
});

it("outside WebKit the link is copied as text", async () => {
  const { write, writeText } = stubClipboardItem(CHROME);
  setup({
    candidates: [cara],
    respond: (c) => (c.url === "/api/invitations/i7/link" ? json({ url: "https://app.example.test/take/abc" }) : undefined),
  });

  await userEvent.click(await screen.findByRole("button", { name: "Copy invitation link" }));

  expect(await screen.findByText("Invitation link copied")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith("https://app.example.test/take/abc");
  expect(write).not.toHaveBeenCalled();
});

it("without a clipboard the copy reports an error", async () => {
  vi.stubGlobal("navigator", { ...navigator, userAgent: CHROME, clipboard: undefined });
  setup({
    candidates: [cara],
    respond: (c) => (c.url === "/api/invitations/i7/link" ? json({ url: "https://app.example.test/take/abc" }) : undefined),
  });

  await userEvent.click(await screen.findByRole("button", { name: "Copy invitation link" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("This browser doesn't allow copying here.");
  expect(screen.queryByText("Invitation link copied")).toBeNull();
});

it("with two live invitations the copy button asks which project", async () => {
  const { copied } = stubClipboardItem();
  setup({
    candidates: [ana],
    respond: (c) => (c.url === "/api/invitations/i2/link" ? json({ url: "https://app.example.test/take/sales" }) : undefined),
  });

  await userEvent.click(await screen.findByRole("button", { name: "Copy invitation link" }));
  expect(menuItems()).toEqual(["Backend round", "Sales round"]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Sales round" }));

  expect(await screen.findByText("Invitation link copied")).toBeVisible();
  expect(await copied()).toBe("https://app.example.test/take/sales");
});

it("a failed action clears the success message", async () => {
  setup({
    candidates: [ana],
    respond: (c) => (c.url === "/api/invitations/i2/resend" ? json(ana.invitations[1]) : json({ error: "Invitation not found." }, 404)),
  });
  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Resend invitation for Sales round" }));
  expect(await screen.findByText("Email sent to ana@example.test.")).toBeVisible();

  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Resend invitation for Backend round" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Invitation not found.");
  expect(screen.queryByText("Email sent to ana@example.test.")).toBeNull();
});

it("no copy button for not invited, expired or submitted-only candidates", async () => {
  const gus = candidate({
    id: "c7",
    name: "Gus Pavel",
    email: "gus@example.test",
    invitations: [invitation({ id: "i11", projectId: "p3", projectName: "Old round", state: "expired" })],
  });
  setup({ candidates: [bob, gus, eve, cara] });
  await screen.findByText("Bob Ionescu");
  for (const name of ["Bob Ionescu", "Gus Pavel", "Eve Marin"]) {
    expect(within(rowOf(name)).queryByRole("button", { name: "Copy invitation link" })).toBeNull();
  }
  expect(within(rowOf("Cara Dinu")).getByRole("button", { name: "Copy invitation link" })).toBeVisible();
});

it("the row menu has Invite to another project, Resend invitation, Edit and Delete", async () => {
  setup({ candidates: [candidate({ ...cara, invitations: [cara.invitations[0]!] })] });
  await openRowMenu("Cara Dinu");
  expect(menuItems()).toEqual(["Invite to another project", "Resend invitation", "Edit", "Cancel invitation", "Delete"]);
});

it("with several invitations the row menu names the project", async () => {
  setup({ candidates: [ana] });
  await openRowMenu("Ana Popescu");
  expect(menuItems()).toEqual([
    "Invite to another project",
    "Resend invitation for Backend round",
    "Resend invitation for Sales round",
    "Resend invitation for Old round",
    "Edit",
    "Cancel Backend round",
    "Cancel Sales round",
    "Cancel Old round",
    "Delete",
  ]);
});

it("not invited candidates show an Invite button", async () => {
  setup({ candidates: [ana, bob], projects: [project({ id: "p1", name: "Backend round" })] });
  await screen.findByText("Bob Ionescu");
  expect(within(rowOf("Ana Popescu")).queryByRole("button", { name: "Invite" })).toBeNull();
  await openRowMenu("Bob Ionescu");
  expect(menuItems()).toEqual(["Edit", "Delete"]);
  await userEvent.keyboard("{Escape}");

  await userEvent.click(within(rowOf("Bob Ionescu")).getByRole("button", { name: "Invite" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit candidate" });
  expect(within(dialog).getByLabelText("Full name")).toHaveValue("Bob Ionescu");
  expect(within(dialog).getByRole("checkbox", { name: "Backend round" })).not.toBeChecked();
});

it("Download CSV exports the visible rows", async () => {
  const created: Blob[] = [];
  URL.createObjectURL = (b: Blob) => (created.push(b), "blob:x");
  URL.revokeObjectURL = () => {};
  const names: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    names.push(this.download);
  });
  setup({ candidates: [ana, bob, cara, eve] });
  await screen.findByText("Ana Popescu");
  await userEvent.click(screen.getByRole("button", { name: "Status: All" }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: /^Expired/ }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search candidates" }), "cara");
  await userEvent.click(screen.getByRole("button", { name: "Download CSV" }));

  expect(names).toHaveLength(1);
  expect(names[0]).toMatch(/^candidates-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await new Promise<string>((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.readAsText(created[0]!);
  });
  expect(text.replace(/^﻿/, "")).toBe("Name,Email,Status,Projects,Extra time\nCara Dinu,cara@example.test,Expired,\"Backend round; Old round\",");
});

it("new candidate creates and invites the ticked projects", async () => {
  const calls = setup({
    candidates: [],
    projects: [
      project({ id: "p1", name: "Backend round" }),
      project({ id: "p2", name: "Sales round" }),
      project({ id: "p3", name: "Old round", status: "archived" }),
      project({ id: "p4", name: "No file yet", status: "draft", assessment: null }),
      project({ id: "p5", name: "Not open yet", status: "ready" }),
    ],
    respond: (c) =>
      c.url === "/api/candidates"
        ? json(candidate({ id: "c9", name: "Cora Dima", email: "cora@example.test", extraTime: 50 }), 201)
        : c.url === "/api/candidates/c9/invitations"
          ? json(invitation({ id: "i9", projectId: "p2", projectName: "Sales round" }), 201)
          : undefined,
  });
  await userEvent.click(await screen.findByRole("button", { name: "New candidate" }));
  const dialog = await screen.findByRole("dialog", { name: "New candidate" });

  expect(within(dialog).queryByRole("checkbox", { name: "Old round" })).toBeNull();
  expect(within(dialog).queryByRole("checkbox", { name: "No file yet" })).toBeNull();
  expect(within(dialog).queryByRole("checkbox", { name: "Not open yet" })).toBeNull();
  expect(within(dialog).getByText("An accommodation, for example for dyslexia.")).toBeVisible();
  await userEvent.type(within(dialog).getByLabelText("Full name"), "  Cora Dima ");
  await userEvent.type(within(dialog).getByLabelText("Email"), "cora@example.test");
  await chooseOption(userEvent.setup(), within(dialog).getByRole("combobox", { name: "Extra time" }), "+50%");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Sales round" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls).toEqual([
    { method: "POST", url: "/api/candidates", body: { name: "Cora Dima", email: "cora@example.test", extraTime: 50 } },
    { method: "POST", url: "/api/candidates/c9/invitations", body: { projectId: "p2", start: { mode: "manual" }, coordinatorId: "u1" } },
  ]);
});

it("a new candidate invited at a set time can get a calendar invite", async () => {
  const calls = setup({
    candidates: [],
    projects: [project({ id: "p2", name: "Sales round" })],
    respond: (c) =>
      c.url === "/api/candidates"
        ? json(candidate({ id: "c9", name: "Cora Dima", email: "cora@example.test" }), 201)
        : c.url === "/api/candidates/c9/invitations"
          ? json(invitation({ id: "i9", projectId: "p2", projectName: "Sales round" }), 201)
          : undefined,
  });
  await userEvent.click(await screen.findByRole("button", { name: "New candidate" }));
  const dialog = await screen.findByRole("dialog", { name: "New candidate" });
  await userEvent.type(within(dialog).getByLabelText("Full name"), "Cora Dima");
  await userEvent.type(within(dialog).getByLabelText("Email"), "cora@example.test");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Sales round" }));
  expect(within(dialog).queryByRole("checkbox", { name: "Attach calendar invite to email" })).toBeNull();
  await userEvent.click(within(dialog).getByRole("radio", { name: /^At a set time/ }));
  expect(await within(dialog).findByRole("checkbox", { name: "Attach calendar invite to email" })).toBeChecked();
  await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const start = (calls[1]!.body as { start: { mode: string; calendarInvite?: boolean } }).start;
  expect([start.mode, start.calendarInvite]).toEqual(["at", true]);
});

it("editing unticks a project and cancels that invitation", async () => {
  const calls = setup({
    candidates: [candidate({ ...ana, invitations: [ana.invitations[0]!, ana.invitations[1]!] })],
    projects: [project({ id: "p1", name: "Backend round" }), project({ id: "p2", name: "Sales round" }), project({ id: "p5", name: "Support" })],
    respond: (c) =>
      c.method === "PATCH"
        ? json(ana)
        : c.method === "DELETE"
          ? new Response(null, { status: 204 })
          : c.method === "POST"
            ? json(invitation({ id: "i5", projectId: "p5", projectName: "Support" }), 201)
            : undefined,
  });
  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit candidate" });
  expect(within(dialog).getByLabelText("Full name")).toHaveValue("Ana Popescu");
  expect(within(dialog).getByRole("checkbox", { name: "Backend round" })).toBeChecked();
  expect(within(dialog).getByRole("checkbox", { name: "Support" })).not.toBeChecked();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Sales round" }));
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Support" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls).toEqual([
    { method: "PATCH", url: "/api/candidates/c1", body: { name: "Ana Popescu", email: "ana@example.test", extraTime: 25 } },
    { method: "DELETE", url: "/api/invitations/i2" },
    { method: "POST", url: "/api/candidates/c1/invitations", body: { projectId: "p5", start: { mode: "manual" }, coordinatorId: "u1" } },
  ]);
});

it("invite to another project opens the candidate's projects", async () => {
  setup({ candidates: [cara], projects: [project({ id: "p1", name: "Backend round" }), project({ id: "p5", name: "Support" })] });
  await openRowMenu("Cara Dinu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Invite to another project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit candidate" });
  expect(within(dialog).getByRole("checkbox", { name: "Backend round" })).toBeChecked();
  expect(within(dialog).getByRole("checkbox", { name: "Support" })).not.toBeChecked();
});

it("resends an email and cancels an invitation after confirming", async () => {
  const calls = setup({
    candidates: [ana],
    respond: (c) => (c.method === "DELETE" ? new Response(null, { status: 204 }) : json(ana.invitations[1])),
  });
  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Resend invitation for Sales round" }));
  expect(await screen.findByText("Email sent to ana@example.test.")).toBeVisible();

  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Cancel Backend round" }));
  const ask = await screen.findByRole("dialog", { name: "Cancel invitation" });
  expect(within(ask).getByText("Cancel Backend round for Ana Popescu? The link stops working.")).toBeVisible();
  await userEvent.click(within(ask).getByRole("button", { name: "Cancel invitation" }));
  await vi.waitFor(() => expect(calls.at(-1)).toEqual({ method: "DELETE", url: "/api/invitations/i1" }));
  expect(calls[0]).toMatchObject({ method: "POST", url: "/api/invitations/i2/resend" });
});

it("deletes a candidate after confirming", async () => {
  const calls = setup({ candidates: [bob], respond: () => new Response(null, { status: 204 }) });
  await openRowMenu("Bob Ionescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  const ask = await screen.findByRole("dialog", { name: "Delete candidate" });
  expect(within(ask).getByText("Delete Bob Ionescu? Their invitations and results are deleted, and their links stop working.")).toBeVisible();
  await userEvent.click(within(ask).getByRole("button", { name: "Delete" }));
  await vi.waitFor(() => expect(calls).toEqual([{ method: "DELETE", url: "/api/candidates/c2" }]));
});

it("an API error shows in the dialog", async () => {
  setup({
    candidates: [],
    respond: () => json({ error: "A candidate with this email already exists." }, 409),
  });
  await userEvent.click(await screen.findByRole("button", { name: "New candidate" }));
  const dialog = await screen.findByRole("dialog", { name: "New candidate" });
  await userEvent.type(within(dialog).getByLabelText("Full name"), "Ana");
  await userEvent.type(within(dialog).getByLabelText("Email"), "ana@example.test");
  await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

  expect(await within(dialog).findByRole("alert")).toHaveTextContent("A candidate with this email already exists.");
  expect(screen.getByRole("dialog", { name: "New candidate" })).toBeVisible();
});

it("a failed invite after creating closes the dialog, refreshes and reports it", async () => {
  const calls = setup({
    candidates: [],
    projects: [project({ id: "p1", name: "Backend round" })],
    respond: (c) =>
      c.url === "/api/candidates"
        ? json(candidate({ id: "c9", name: "Cora Dima", email: "cora@example.test" }), 201)
        : json({ error: "Invitation limit reached." }, 429),
  });
  await userEvent.click(await screen.findByRole("button", { name: "New candidate" }));
  const dialog = await screen.findByRole("dialog", { name: "New candidate" });
  await userEvent.type(within(dialog).getByLabelText("Full name"), "Cora Dima");
  await userEvent.type(within(dialog).getByLabelText("Email"), "cora@example.test");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Backend round" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

  expect(await screen.findByText("Cora Dima was saved, but an invitation failed: Invitation limit reached.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  await vi.waitFor(() => expect(listCalls).toBe(2));
  expect(calls.map((c) => c.url)).toEqual(["/api/candidates", "/api/candidates/c9/invitations"]);
});

it("a failed cancel after editing closes the dialog and reports it", async () => {
  const calls = setup({
    candidates: [candidate({ ...ana, invitations: [ana.invitations[0]!] })],
    projects: [project({ id: "p1", name: "Backend round" })],
    respond: (c) => (c.method === "PATCH" ? json(ana) : json({ error: "Invitation not found." }, 404)),
  });
  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit candidate" });
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Backend round" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));

  expect(await screen.findByText("Ana Popescu was saved, but an invitation failed: Invitation not found.")).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.map((c) => c.method)).toEqual(["PATCH", "DELETE"]);
});

it("shows in progress and submitted with the score", async () => {
  const dan = candidate({
    id: "c3",
    name: "Dan Radu",
    email: "dan@example.test",
    invitations: [
      invitation({ id: "i1", projectId: "p1", projectName: "Backend round", state: "in_progress", attempts: 1 }),
      invitation({
        id: "i2",
        projectId: "p2",
        projectName: "Sales round",
        state: "submitted",
        attempts: 2,
        retakesLeft: 0,
        score: { total: 14, max: 20, result: "ok" },
        submittedAt: 5,
      }),
      invitation({
        id: "i3",
        projectId: "p3",
        projectName: "Old round",
        state: "invited",
        attempts: 1,
        retakesLeft: 1,
        score: { total: 9, max: 20, result: "fail" },
      }),
    ],
  });
  setup({ candidates: [dan] });

  expect(await screen.findByText("Backend round · In progress")).toBeVisible();
  expect(screen.getByText("Sales round · Submitted · 14/20 · 2 attempts")).toBeVisible();
  expect(screen.getByText("Old round · last score 9/20")).toBeVisible();
  expect(within(rowOf("Dan Radu")).getByTestId("status")).toHaveAttribute("data-status", "in_progress");
  expect(within(rowOf("Dan Radu")).getByTestId("status")).toHaveTextContent("In progress");
});

it("allow retake asks in the app dialog, calls the API and shows the status", async () => {
  vi.stubGlobal("confirm", vi.fn(() => true));
  const done = invitation({
    id: "i1",
    projectId: "p1",
    projectName: "Backend round",
    state: "submitted",
    attempts: 1,
    retakesLeft: 0,
    score: { total: 14, max: 20, result: "ok" },
    submittedAt: 5,
  });
  const calls = setup({
    candidates: [candidate({ id: "c1", name: "Ana Popescu", email: "ana@example.test", invitations: [done] })],
    respond: (c) => (c.url === "/api/invitations/i1/retake" ? json({ ...done, state: "invited", retakesLeft: 1 }) : undefined),
  });
  await openRowMenu("Ana Popescu");
  await userEvent.click(screen.getByRole("menuitem", { name: "Allow retake" }));

  const ask = await screen.findByRole("dialog", { name: "Allow retake" });
  expect(
    within(ask).getByText(
      "Allow Ana Popescu to take Backend round again? The earlier attempt is kept and the new one counts as a candidate this month.",
    ),
  ).toBeVisible();
  expect(window.confirm).not.toHaveBeenCalled();
  await userEvent.click(within(ask).getByRole("button", { name: "Allow retake" }));
  expect(await screen.findByText("Ana Popescu can take Backend round again.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/invitations/i1/retake", body: undefined }]);
});

it("offers no retake while one is waiting or the attempt is not finished", async () => {
  setup({
    candidates: [
      candidate({
        id: "c1",
        name: "Ana Popescu",
        email: "ana@example.test",
        invitations: [
          invitation({ id: "i1", projectId: "p1", projectName: "Backend round", state: "submitted", attempts: 1, retakesLeft: 1 }),
          invitation({ id: "i2", projectId: "p2", projectName: "Sales round", state: "in_progress", attempts: 1 }),
        ],
      }),
    ],
  });
  await openRowMenu("Ana Popescu");
  expect(screen.queryByRole("menuitem", { name: /Allow retake/ })).toBeNull();
});

it("shows the status with the score for to review", async () => {
  const fay = candidate({
    id: "c8",
    name: "Fay Marin",
    email: "fay@example.test",
    invitations: [
      invitation({ id: "i1", projectId: "p1", projectName: "Backend round", state: "submitted", attempts: 1, retakesLeft: 0, score: { total: 7, max: 10, result: "ok" } }),
    ],
  });
  setup({ candidates: [fay] });
  const row = (await screen.findByText("Fay Marin")).closest("tr")!;
  expect(within(row).getByTestId("status")).toHaveAttribute("title", "Backend round: To review · 7/10");
  expect(within(row).getByTestId("status")).toHaveAttribute("data-status", "to_review");
  expect(within(row).getByTestId("status")).toHaveTextContent("To review · 7/10");
});

it("delete by email asks and confirms", async () => {
  const calls = setup({
    candidates: [ana],
    respond: (c) => (c.method === "POST" && c.url === "/api/candidates/erase" ? json({ ok: true }) : undefined),
  });
  await screen.findByText("Ana Popescu");
  await userEvent.click(screen.getByRole("button", { name: "More" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete by email…" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete everything about an email address" });
  expect(
    within(dialog).getByText(
      "Deletes the candidate with this email address, with their invitations, answers and decisions. This can't be undone. Copies in backups are gone within 30 days.",
    ),
  ).toBeVisible();
  const before = listCalls;
  await userEvent.type(within(dialog).getByLabelText("Email address"), "ana@example.test");
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete everything" }));

  expect(await screen.findByText("Everything about ana@example.test is deleted.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/candidates/erase", body: { email: "ana@example.test" } }]);
  expect(screen.queryByRole("dialog", { name: "Delete everything about an email address" })).toBeNull();
  await waitFor(() => expect(listCalls).toBeGreaterThan(before));
});

it("extra time is written without a space", async () => {
  setup({ candidates: [] });
  await userEvent.click(await screen.findByRole("button", { name: "New candidate" }));
  const dialog = await screen.findByRole("dialog", { name: "New candidate" });
  await userEvent.click(within(dialog).getByRole("combobox", { name: "Extra time" }));
  expect(await screen.findByRole("option", { name: "+25%" })).toBeVisible();
});
