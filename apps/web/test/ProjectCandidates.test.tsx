import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { chooseOption, renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { CandidateView, InvitationView, ProjectDetail } from "../src/api";
import { inviteOptionsOf, initialStart, startChoiceOf } from "../src/pages/candidates/StartOptions";
import { projectCandidatesCsv, projectStatus } from "../src/pages/projects/ProjectCandidates";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname + l.search}</span>;
}

const NOON = (d: number) => Date.UTC(2026, 11, d, 12, 0);

const project = (over: Partial<ProjectDetail> = {}): ProjectDetail =>
  ({
    id: "p1",
    name: "Backend round",
    description: "",
    welcome: "",
    status: "active",
    statusChangedAt: 1,
    suspendedAt: null,
    deletedAt: null,
    linkDays: 14,
    createdAt: 1,
    fileName: "java.json",
    uploadedAt: 1,
    uploadedBy: null,
    assessment: {
      title: "Java basics",
      description: "",
      shuffleQuestions: false,
      totalTimeMinutes: 8,
      sections: [{ id: "A", title: "Reading", questions: [{ id: "A1", title: "Q", type: "RADIO", options: ["1", "2"], correctAnswers: ["1"], points: 2 }] }],
    },
    ...over,
  }) as ProjectDetail;

const inv = (over: Partial<InvitationView>): InvitationView => ({
  opensAt: null,
  coordinator: null,
  id: "i?",
  projectId: "p1",
  projectName: "Backend round",
  state: "invited",
  sentAt: NOON(8),
  expiresAt: NOON(22),
  attempts: 0,
  retakesLeft: 1,
  score: null,
  submittedAt: null,
  decision: null,
  ...over,
});

const cand = (id: string, name: string, invitations: InvitationView[], extraTime: CandidateView["extraTime"] = 0): CandidateView => ({
  id,
  name,
  email: `${name.split(" ")[0]!.toLowerCase()}@example.com`,
  extraTime,
  createdAt: 1,
  invitations,
});

const CANDIDATES: CandidateView[] = [
  cand("c1", "Maya Lind", [inv({ id: "i1" })], 25),
  cand("c2", "Daniel Okoro", [
    inv({ id: "i2", state: "submitted", attempts: 1, retakesLeft: 0, score: { total: 34, max: 40, result: "ok" }, submittedAt: NOON(9), decision: "advance" }),
    inv({ id: "i9", projectId: "p2", projectName: "Frontend round" }),
  ]),
  cand("c3", "Ines Costa", [inv({ id: "i3", state: "in_progress", attempts: 1 })]),
  cand("c4", "Tom Weber", [inv({ id: "i4", state: "expired", sentAt: null, expiresAt: NOON(5) })]),
  // Invited elsewhere only: not on this tab, but offered in the invite dialog.
  cand("c5", "Lea Brandt", [inv({ id: "i5", projectId: "p2", projectName: "Frontend round" })]),
];

const member = (userId: string, name: string, role: string) =>
  ({ userId, name, email: `${name.split(" ")[0]!.toLowerCase()}@example.com`, role, joinedAt: 1, emailConfirmed: true });
const MEMBERS = [member("u1", "Ada Owner", "owner")];

type Call = { method: string; url: string; body: unknown };

function setup(p: ProjectDetail = project(), routes: Record<string, (body: unknown) => Response> = {}) {
  const calls: Call[] = [];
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
      if (method === "GET" && url === "/api/candidates") return json(CANDIDATES);
      if (method === "GET" && url === "/api/members") return json(MEMBERS);
      if (method === "GET" && url === "/api/usage") return json({ month: "2026-12", started: 0, cap: 50, reached: false, invitesSent: 0, inviteLimit: 500 });
      if (method === "GET" && url.endsWith("/evaluations"))
        return json({
          project: { id: p.id, name: p.name, totalTimeMinutes: 8, sectionIds: ["A"] },
          rows: [{ invitationId: "i2", attemptId: "a2" }],
        });
      if (method === "GET" && url.startsWith("/api/projects/")) return json(p);
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const route = routes[`${method} ${url}`];
      return route ? route(body) : json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/app/projects/${p.id}?tab=candidates`]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const table = () => screen.findByRole("table", { name: "Candidates in Backend round" });
const rowOf = (t: HTMLElement, name: string) => within(t).getByText(name).closest("tr") as HTMLElement;

it("has a Candidates tab between Evaluations and Assessment", async () => {
  setup();
  const tabs = await screen.findAllByRole("tab");
  expect(tabs.map((t) => t.textContent)).toEqual(["Evaluations", "Candidates", "Assessment"]);
  expect(screen.getByRole("tab", { name: "Candidates" })).toHaveAttribute("aria-selected", "true");
});

it("lists only this project's candidates with status, invite date, link and extra time", async () => {
  setup();
  const t = await table();
  expect(within(t).getAllByRole("row")).toHaveLength(5);
  expect(within(t).queryByText("Lea Brandt")).toBeNull();

  const maya = rowOf(t, "Maya Lind");
  expect(maya).toHaveTextContent("Not started");
  expect(maya).toHaveTextContent("8 Dec 2026");
  expect(maya).toHaveTextContent("Expires 22 Dec 2026");
  expect(maya).toHaveTextContent("+25%");
  expect(within(maya).getByRole("button", { name: "Copy invitation link for Maya Lind" })).toBeVisible();
  expect(within(maya).getByRole("button", { name: "Resend invitation to Maya Lind" })).toBeVisible();

  const daniel = rowOf(t, "Daniel Okoro");
  expect(daniel).toHaveTextContent("Submitted · 34/40 · Advance");
  expect(daniel).toHaveTextContent("Submitted 9 Dec 2026");
  expect(within(daniel).queryByRole("button", { name: /Copy invitation link/ })).toBeNull();
  expect(within(daniel).queryByRole("button", { name: /Resend/ })).toBeNull();

  expect(rowOf(t, "Ines Costa")).toHaveTextContent("Started");
  const tom = rowOf(t, "Tom Weber");
  expect(tom).toHaveTextContent("Not sent");
  expect(tom).toHaveTextContent("Expired 5 Dec 2026");
});

it("filters by status chip and by search", async () => {
  const user = userEvent.setup();
  setup();
  const t = await table();
  expect(screen.getByRole("button", { name: "All 4" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "Submitted 1" }));
  expect(within(t).getAllByRole("row")).toHaveLength(2);
  expect(within(t).getByText("Daniel Okoro")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "All 4" }));
  await user.type(screen.getByRole("searchbox", { name: "Search this project's candidates" }), "ines@");
  expect(within(t).getAllByRole("row")).toHaveLength(2);
  expect(within(t).getByText("Ines Costa")).toBeVisible();
});

it("opens the evaluation from the row menu", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Actions for Daniel Okoro" }));
  expect(screen.getByRole("menuitem", { name: "Allow a retake" })).toBeVisible();
  await user.click(screen.getByRole("menuitem", { name: "Open evaluation" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/evaluations/a2"));
});

it("a candidate without a submitted attempt has no evaluation or retake in the menu", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Actions for Maya Lind" }));
  expect(screen.queryByRole("menuitem", { name: "Open evaluation" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Allow a retake" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Remove from project" })).toBeVisible();
});

it("removes a candidate from the project after confirming", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), { "DELETE /api/invitations/i1": () => new Response(null, { status: 204 }) });
  await table();
  await user.click(screen.getByRole("button", { name: "Actions for Maya Lind" }));
  await user.click(screen.getByRole("menuitem", { name: "Remove from project" }));
  const dialog = screen.getByRole("dialog");
  expect(dialog).toHaveTextContent("Remove Maya Lind from Backend round?");
  await user.click(within(dialog).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(calls).toContainEqual({ method: "DELETE", url: "/api/invitations/i1", body: undefined }));
  expect(await screen.findByText("Maya Lind removed from Backend round.")).toBeVisible();
});

it("resends the invitation", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), { "POST /api/invitations/i1/resend": () => json(inv({ id: "i1" })) });
  const t = await table();
  await user.click(within(rowOf(t, "Maya Lind")).getByRole("button", { name: "Resend invitation to Maya Lind" }));
  await waitFor(() => expect(calls.map((c) => `${c.method} ${c.url}`)).toContain("POST /api/invitations/i1/resend"));
  expect(await screen.findByText("Email sent to maya@example.com.")).toBeVisible();
});

it("invites an existing candidate and a new one to this project only", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), {
    "POST /api/candidates": () => json(cand("c6", "Noor Haddad", [])),
    "POST /api/candidates/c5/invitations": () => json(inv({ id: "i6" })),
    "POST /api/candidates/c6/invitations": () => json(inv({ id: "i7" })),
  });
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog", { name: "Invite candidates to Backend round" });
  expect(within(dialog).getByRole("button", { name: "Invite" })).toBeVisible();
  const picker = within(dialog).getByRole("combobox", { name: "Your candidates" });
  // Only candidates not already in this project are offered.
  await user.click(picker);
  expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["Lea Brandtlea@example.com"]);
  await chooseOption(user, picker, /Lea Brandt/);
  await user.keyboard("{Escape}");
  expect(within(dialog).getByText("Lea Brandt")).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Remove Lea Brandt" })).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Invite 1" })).toBeVisible();
  // The new candidate's fields are folded away until asked for.
  expect(within(dialog).queryByLabelText("Full name")).toBeNull();
  const add = within(dialog).getByRole("button", { name: "Add a new candidate" });
  expect(add).toHaveAttribute("aria-expanded", "false");
  await user.click(add);
  expect(add).toHaveAttribute("aria-expanded", "true");
  await user.type(await within(dialog).findByLabelText("Full name"), "Noor Haddad");
  await user.type(within(dialog).getByLabelText("Email"), "noor@example.com");
  await user.click(within(dialog).getByRole("button", { name: "Invite 2" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls.filter((c) => c.method === "POST")).toEqual([
    { method: "POST", url: "/api/candidates", body: { name: "Noor Haddad", email: "noor@example.com", extraTime: 0 } },
    { method: "POST", url: "/api/candidates/c5/invitations", body: { projectId: "p1", start: { mode: "manual" }, coordinatorId: "u1" } },
    { method: "POST", url: "/api/candidates/c6/invitations", body: { projectId: "p1", start: { mode: "manual" }, coordinatorId: "u1" } },
  ]);
  expect(await screen.findByText("2 candidates invited to Backend round.")).toBeVisible();
});

it("a picked candidate's chip is removed with the keyboard", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  const picker = within(dialog).getByRole("combobox", { name: "Your candidates" });
  await chooseOption(user, picker, /Lea Brandt/);
  await user.keyboard("{Escape}");
  const remove = within(dialog).getByRole("button", { name: "Remove Lea Brandt" });
  // From the search field, one Shift+Tab back reaches the chip's ×.
  expect(picker).toHaveFocus();
  await user.tab({ shift: true });
  expect(remove).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(within(dialog).queryByRole("button", { name: "Remove Lea Brandt" })).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Invite" })).toBeVisible();
  // Backspace in the empty search field takes back the last chip.
  await chooseOption(user, picker, /Lea Brandt/);
  await user.keyboard("{Escape}");
  expect(within(dialog).getByRole("button", { name: "Invite 1" })).toBeVisible();
  expect(picker).toHaveFocus();
  await user.keyboard("{Backspace}");
  expect(within(dialog).queryByRole("button", { name: "Remove Lea Brandt" })).toBeNull();
  expect(within(dialog).getByRole("button", { name: "Invite" })).toBeVisible();
});

it("the candidate picker says when no one matches", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  await user.type(within(dialog).getByRole("combobox", { name: "Your candidates" }), "zzz");
  expect(await screen.findByText("No one found")).toBeVisible();
});

it("a new candidate's missing field opens the folded section and takes the focus", async () => {
  const user = userEvent.setup();
  const calls = setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  const add = within(dialog).getByRole("button", { name: "Add a new candidate" });
  await user.click(add);
  await user.type(await within(dialog).findByLabelText("Full name"), "Noor Haddad");
  await user.click(add);
  await waitFor(() => expect(within(dialog).queryByLabelText("Full name")).toBeNull());
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  expect(within(dialog).getByText("Enter the new candidate's email.")).toBeVisible();
  expect(add).toHaveAttribute("aria-expanded", "true");
  await waitFor(() => expect(within(dialog).getByLabelText("Email")).toHaveFocus());
  // Only an email typed: the name is asked for, with its field focused.
  await user.clear(within(dialog).getByLabelText("Full name"));
  await user.type(within(dialog).getByLabelText("Email"), "noor@example.com");
  await user.click(add);
  await waitFor(() => expect(within(dialog).queryByLabelText("Full name")).toBeNull());
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  expect(within(dialog).getByText("Enter the new candidate's name.")).toBeVisible();
  await waitFor(() => expect(within(dialog).getByLabelText("Full name")).toHaveFocus());
  expect(calls).toEqual([]);
});

it("a refused invitation takes back the candidate the dialog just added, so trying again works", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), {
    "POST /api/candidates": () => json(cand("c6", "Noor Haddad", [])),
    "POST /api/candidates/c6/invitations": () => json({ error: "A new organization can send 25 invitation emails a day in its first week. Try again tomorrow." }, 429),
    "DELETE /api/candidates/c6": () => new Response(null, { status: 204 }),
  });
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Add a new candidate" }));
  await user.type(await within(dialog).findByLabelText("Full name"), "Noor Haddad");
  await user.type(within(dialog).getByLabelText("Email"), "noor@example.com");
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  expect(await within(dialog).findByText("A new organization can send 25 invitation emails a day in its first week. Try again tomorrow.")).toBeVisible();
  expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
    "POST /api/candidates",
    "POST /api/candidates/c6/invitations",
    "DELETE /api/candidates/c6",
  ]);
});

it("the invite dialog asks for a choice and shows a taken email", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), { "POST /api/candidates": () => json({ error: "A candidate with this email already exists." }, 409) });
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Invite" }));
  expect(within(dialog).getByText("Tick a candidate or add a new one.")).toBeVisible();
  const add = within(dialog).getByRole("button", { name: "Add a new candidate" });
  await user.click(add);
  await user.type(await within(dialog).findByLabelText("Full name"), "Maya Lind");
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  expect(within(dialog).getByText("Enter the new candidate's email.")).toBeVisible();
  // Folding the section away keeps what was typed.
  await user.click(add);
  await waitFor(() => expect(within(dialog).queryByLabelText("Full name")).toBeNull());
  await user.click(add);
  expect(await within(dialog).findByLabelText("Full name")).toHaveValue("Maya Lind");
  await user.type(within(dialog).getByLabelText("Email"), "maya@example.com");
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  expect(await within(dialog).findByText("A candidate with this email already exists.")).toBeVisible();
  expect(calls.filter((c) => c.url.endsWith("/invitations"))).toEqual([]);
});

it("a project that isn't active offers no invitations", async () => {
  setup(project({ status: "suspended", suspendedAt: 2 }));
  await table();
  expect(screen.queryByRole("button", { name: "Invite candidates" })).toBeNull();
  expect(screen.getByRole("button", { name: "Download CSV" })).toBeEnabled();
});

it("an empty project says so", async () => {
  setup(project({ id: "p3", name: "Empty round" }));
  expect(await screen.findByText("No one is invited to this project yet.")).toBeVisible();
});

it("the CSV has one line per candidate in this project", () => {
  const rows = CANDIDATES.flatMap((c) =>
    c.invitations.filter((i) => i.projectId === "p1").map((i) => ({ candidate: c, invitation: i, status: projectStatus(i) })),
  );
  const lines = projectCandidatesCsv(rows).trim().split("\r\n");
  expect(lines[0]).toBe("Name,Email,Status,Invited,Link,Extra time");
  expect(lines).toHaveLength(5);
  expect(lines[1]).toBe("Maya Lind,maya@example.com,Not started,8 Dec 2026,Expires 22 Dec 2026,+25%");
  expect(lines[2]).toBe("Daniel Okoro,daniel@example.com,Submitted · 34/40 · Advance,8 Dec 2026,Submitted 9 Dec 2026,");
});

it("waiting and scheduled rows show their status and a green Start that opens the test after a confirm", async () => {
  const user = userEvent.setup();
  CANDIDATES.push(
    cand("c7", "Ben Okafor", [inv({ id: "i7", state: "waiting" })]),
    cand("c8", "Ada Vance", [inv({ id: "i8", state: "scheduled", opensAt: NOON(15) })]),
  );
  try {
    const calls = setup(project(), { "POST /api/invitations/i7/start": () => json(inv({ id: "i7", state: "invited", opensAt: NOON(12) })) });
    const t = await table();
    const ben = rowOf(t, "Ben Okafor");
    expect(within(ben).getByText("Waiting for start")).toBeVisible();
    const ada = rowOf(t, "Ada Vance");
    expect(within(ada).getByText(/^Scheduled · 15 Dec, \d\d:\d\d$/)).toBeVisible();
    expect(within(ada).getByRole("button", { name: "Start the assessment for Ada Vance" })).toHaveTextContent("Start now");
    expect(within(ben).getByRole("button", { name: "Start the assessment for Ben Okafor" })).toHaveTextContent(/^Start$/);
    // The filter's "Waiting for start" holds both.
    expect(screen.getByRole("button", { name: "Waiting for start 2" })).toBeVisible();

    await user.click(within(ben).getByRole("button", { name: "Start the assessment for Ben Okafor" }));
    const dialog = screen.getByRole("dialog", { name: "Start the assessment" });
    expect(dialog).toHaveTextContent("Vettora doesn't send an email: tell Ben yourself that the assessment has started.");
    await user.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() => expect(calls).toContainEqual({ method: "POST", url: "/api/invitations/i7/start", body: undefined }));
    expect(await screen.findByText("Started. Ben can begin now.")).toBeVisible();
  } finally {
    CANDIDATES.splice(-2);
  }
});

it("shows each status as a badge carrying its status key", async () => {
  setup();
  const t = await table();
  expect(within(rowOf(t, "Maya Lind")).getByTestId("status")).toHaveAttribute("data-status", "not_started");
  expect(within(rowOf(t, "Daniel Okoro")).getByTestId("status")).toHaveAttribute("data-status", "submitted");
  expect(within(rowOf(t, "Ines Costa")).getByTestId("status")).toHaveAttribute("data-status", "in_progress");
  expect(within(rowOf(t, "Tom Weber")).getByTestId("status")).toHaveAttribute("data-status", "expired");
});

it("the start options offer Anytime, a set time and a manual start (the default)", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  const group = within(dialog).getByRole("radiogroup", { name: "When can they start?" });
  expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual([
    "AnytimeThey can begin as soon as they open the link.",
    "At a set timeIt opens by itself at the date and time you pick.",
    "Manual startDefaultIt stays closed until someone on the team presses Start in the candidate list.",
  ]);
  expect(within(dialog).getByRole("radio", { name: /^Anytime/ })).toBeInTheDocument();
  expect(within(dialog).queryByRole("radio", { name: /^Now/ })).toBeNull();
  expect(within(dialog).getByText("They can begin as soon as they open the link.")).toBeVisible();
  expect(within(dialog).getByRole("radio", { name: /^Manual start/ })).toBeChecked();
});

it("Anytime is sent as the start mode now", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), { "POST /api/candidates/c5/invitations": () => json(inv({ id: "i6" })) });
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  await chooseOption(user, within(dialog).getByRole("combobox", { name: "Your candidates" }), /Lea Brandt/);
  await user.click(within(dialog).getByRole("radio", { name: /^Anytime/ }));
  expect(within(dialog).getByRole("radio", { name: /^Anytime/ })).toBeChecked();
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toEqual([
    { method: "POST", url: "/api/candidates/c5/invitations", body: { projectId: "p1", start: { mode: "now" }, coordinatorId: "u1" } },
  ]));
});

it("a set time is one date-and-time field, tomorrow 09:00 at first, and the zone is named", async () => {
  const user = userEvent.setup();
  const calls = setup(project(), { "POST /api/candidates/c5/invitations": () => json(inv({ id: "i6" })) });
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).queryByLabelText("Date and time")).toBeNull();
  await user.click(within(dialog).getByRole("radio", { name: /^At a set time/ }));
  expect(await within(dialog).findByLabelText("Date and time")).toBeVisible();
  expect(within(dialog).queryByLabelText("Date")).toBeNull();
  expect(within(dialog).queryByLabelText("Time")).toBeNull();
  expect(within(dialog).getByText(/^Your time \(.+\)\. Candidates see it in their own time\.$/)).toBeVisible();
  await chooseOption(user, within(dialog).getByRole("combobox", { name: "Your candidates" }), /Lea Brandt/);
  await user.click(within(dialog).getByRole("button", { name: "Invite 1" }));
  await waitFor(() => expect(calls.filter((c) => c.method === "POST")).toHaveLength(1));
  const start = (calls.find((c) => c.method === "POST")!.body as { start: { mode: string; at: number } }).start;
  const when = new Date(start.at);
  expect([start.mode, when.getHours(), when.getMinutes()]).toEqual(["at", 9, 0]);
  expect(start.at).toBeGreaterThan(Date.now());
});

it("the coordinator is one searchable field that finds people by name or email, with no separate find box", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  const field = within(dialog).getByRole("combobox", { name: "Coordinator" });
  expect(field).toHaveValue("Ada Owner (you) · Owner");
  expect(within(dialog).queryByLabelText("Find a coordinator")).toBeNull();
  await user.clear(field);
  await user.type(field, "ada@ex");
  expect(await screen.findByRole("option", { name: /Ada Owner/ })).toBeVisible();
});

it("the coordinator search looks at names and emails only, and keeps the chosen person listed", async () => {
  const user = userEvent.setup();
  MEMBERS.push(member("u2", "Ben Ross", "owner"), member("u3", "Cara Diaz", "admin"));
  try {
    setup();
    await table();
    await user.click(screen.getByRole("button", { name: "Invite candidates" }));
    const dialog = screen.getByRole("dialog");
    const field = within(dialog).getByRole("combobox", { name: "Coordinator" });
    // The text of each offered person (initials, name, role).
    const listed = () => within(screen.getByRole("listbox")).getAllByRole("option").map((o) => o.textContent);
    await user.clear(field);
    await user.type(field, "ben@");
    expect(await screen.findByRole("option", { name: /Ben Ross/ })).toBeVisible();
    // "Owner" is Ben's role, not his name: only Ada, whose name has it, is offered.
    await user.clear(field);
    await user.type(field, "owner");
    await waitFor(() => expect(listed()).toEqual(["AOAda Owner (you)Owner"]));
    await user.clear(field);
    await user.click(await screen.findByRole("option", { name: /Cara Diaz/ }));
    expect(field).toHaveValue("Cara Diaz · Admin");
    // "(you)" is not part of anyone's name; Cara stays listed as the one chosen.
    await user.clear(field);
    await user.type(field, "you");
    await waitFor(() => expect(listed()).toEqual(["CDCara DiazAdmin"]));
    await user.clear(field);
    await user.type(field, "zzz");
    await waitFor(() => expect(listed()).toEqual(["CDCara DiazAdmin"]));
  } finally {
    MEMBERS.splice(1);
  }
});

it("the start choices are one tab stop, and the arrow keys move and choose", async () => {
  const user = userEvent.setup();
  setup();
  await table();
  await user.click(screen.getByRole("button", { name: "Invite candidates" }));
  const dialog = screen.getByRole("dialog");
  const radio = (name: RegExp) => within(dialog).getByRole("radio", { name });
  const stops = () => within(dialog).getAllByRole("radio").filter((r) => r.getAttribute("tabindex") === "0");
  for (let i = 0; i < 20 && document.activeElement?.getAttribute("role") !== "radio"; i++) await user.tab();
  expect(radio(/^Manual start/)).toHaveFocus();
  expect(stops()).toEqual([radio(/^Manual start/)]);
  await user.keyboard("{ArrowDown}");
  expect(radio(/^Anytime/)).toHaveFocus();
  expect(radio(/^Anytime/)).toBeChecked();
  expect(stops()).toEqual([radio(/^Anytime/)]);
  await user.keyboard("{ArrowDown}");
  expect(radio(/^At a set time/)).toHaveFocus();
  expect(radio(/^At a set time/)).toBeChecked();
  expect(stops()).toEqual([radio(/^At a set time/)]);
});

it("changing the start of a scheduled candidate opens the same options", async () => {
  const user = userEvent.setup();
  CANDIDATES.push(cand("c8", "Ada Vance", [inv({ id: "i8", state: "scheduled", opensAt: Date.now() + 3 * 24 * 3600 * 1000 })]));
  try {
    setup();
    const t = await table();
    await user.click(within(rowOf(t, "Ada Vance")).getByRole("button", { name: "Actions for Ada Vance" }));
    await user.click(screen.getByRole("menuitem", { name: "Change when they can start" }));
    const dialog = await screen.findByRole("dialog", { name: "Change when they can start" });
    expect(within(dialog).getByRole("radio", { name: /^At a set time/ })).toBeChecked();
    expect(within(dialog).getByLabelText("Date and time")).toBeVisible();
    expect(within(dialog).getByRole("radio", { name: /^Anytime/ })).toBeInTheDocument();
  } finally {
    CANDIDATES.splice(-1);
  }
});

// The night before a daylight-saving change in Europe: the clock is 23:58, the start is 4 or 6 minutes ahead.
it("a set start must be 5 minutes ahead, also across midnight, and the link can't expire before it", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(2026, 9, 24, 23, 58));
    expect(startChoiceOf({ mode: "at", date: "2026-10-25", time: "00:02" })).toBe("Pick a start time at least 5 minutes from now.");
    expect(startChoiceOf({ mode: "at", date: "2026-10-25", time: "00:04" })).toEqual({ mode: "at", at: new Date(2026, 9, 25, 0, 4).getTime() });
    expect(startChoiceOf({ mode: "at", date: "", time: "" })).toBe("Pick the date and time it opens.");
    expect(startChoiceOf({ mode: "now", date: "", time: "" })).toEqual({ mode: "now" });
    expect(inviteOptionsOf({ ...initialStart("u1"), mode: "at", date: "2026-10-26", time: "09:00", expiry: "2026-10-25", expiryTouched: true })).toBe(
      "The link can't expire before the assessment opens.",
    );
  } finally {
    vi.useRealTimers();
  }
});
