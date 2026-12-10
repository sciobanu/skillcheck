import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { CandidateView, InvitationView, ProjectSummary, Usage } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const invitation = (over: Partial<InvitationView> & { id: string; projectId: string; projectName: string }): InvitationView => ({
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
  archived: false,
  createdAt: 1,
  assessment: { title: "T", sectionCount: 1, questionCount: 1, fileQuestionCount: 1, points: 1, totalTimeMinutes: 10, pooled: false },
  ...over,
});
const usage = (over: Partial<Usage> = {}): Usage => ({
  month: "2026-12",
  started: 3,
  cap: 25,
  reached: false,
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
          workspaces: [{ id: "w1", name: "Acme", isOwner: true, dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
        });
      if (method === "GET" && url === "/api/usage") return json(opts.usage ?? usage());
      if (method === "GET" && url === "/api/candidates") {
        listCalls++;
        return json(opts.candidates);
      }
      if (method === "GET" && url === "/api/projects") return json(opts.projects ?? []);
      const call: Call = { method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
      calls.push(call);
      return opts.respond?.(call) ?? json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/candidates"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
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

it("lists candidates with their invitations and the usage line", async () => {
  setup({ candidates: [ana, bob] });

  expect(await screen.findByText("3 of 25 candidates started in December")).toBeVisible();
  const row = screen.getByText("Ana Popescu").closest("tr")!;
  expect(within(row).getByText("ana@example.test")).toBeVisible();
  expect(within(row).getByText("+25%")).toBeVisible();
  expect(within(row).getByRole("button", { name: "Backend round" })).toBeVisible();
  expect(within(row).getByRole("button", { name: "Sales round · Not sent" })).toBeVisible();
  expect(within(row).getByRole("button", { name: "Old round · Expired" })).toBeVisible();
  expect(within(screen.getByText("Bob Ionescu").closest("tr")!).getByText("—")).toBeVisible();
  expect(screen.getByRole("button", { name: "Import CSV" })).toBeEnabled();
  expect(screen.queryByText(/free limit/)).toBeNull();
});

it("shows the empty state", async () => {
  setup({ candidates: [] });
  expect(await screen.findByText("No candidates yet. Add one, or import a CSV file.")).toBeVisible();
});

it("shows the limit notice when the cap is reached", async () => {
  setup({ candidates: [bob], usage: usage({ month: "2026-12", started: 25, reached: true }) });
  expect(
    await screen.findByText(
      "This month's free limit of 25 candidates is reached. Invited candidates can't start until 1 January; anyone who already started can finish.",
    ),
  ).toBeVisible();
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

it("new candidate creates and invites the ticked projects", async () => {
  const calls = setup({
    candidates: [],
    projects: [
      project({ id: "p1", name: "Backend round" }),
      project({ id: "p2", name: "Sales round" }),
      project({ id: "p3", name: "Old round", archived: true }),
      project({ id: "p4", name: "No file yet", assessment: null }),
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
  expect(within(dialog).getByText("An accommodation, for example for dyslexia.")).toBeVisible();
  await userEvent.type(within(dialog).getByLabelText("Full name"), "  Cora Dima ");
  await userEvent.type(within(dialog).getByLabelText("Email"), "cora@example.test");
  await userEvent.selectOptions(within(dialog).getByLabelText("Extra time"), "+50%");
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "Sales round" }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Create" }));

  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(calls).toEqual([
    { method: "POST", url: "/api/candidates", body: { name: "Cora Dima", email: "cora@example.test", extraTime: 50 } },
    { method: "POST", url: "/api/candidates/c9/invitations", body: { projectId: "p2" } },
  ]);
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
  await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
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
    { method: "POST", url: "/api/candidates/c1/invitations", body: { projectId: "p5" } },
  ]);
});

it("copy link puts the link on the clipboard", async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  setup({
    candidates: [ana],
    respond: (c) => (c.url === "/api/invitations/i1/link" ? json({ url: "https://app.example.test/take/abc" }) : undefined),
  });

  await userEvent.click(await screen.findByRole("button", { name: "Backend round" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Copy link" }));

  expect(await screen.findByText("Link copied.")).toBeVisible();
  expect(writeText).toHaveBeenCalledWith("https://app.example.test/take/abc");
});

it("an expired invitation offers no link to copy", async () => {
  setup({ candidates: [ana] });

  await userEvent.click(await screen.findByRole("button", { name: /Old round/ }));

  expect(screen.queryByRole("menuitem", { name: "Copy link" })).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Resend email" })).toBeVisible();
});

it("resends an email and cancels an invitation after confirming", async () => {
  const calls = setup({
    candidates: [ana],
    respond: (c) => (c.method === "DELETE" ? new Response(null, { status: 204 }) : json(ana.invitations[1])),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Sales round · Not sent" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Resend email" }));
  expect(await screen.findByText("Email sent to ana@example.test.")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Backend round" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Cancel invitation" }));
  const ask = await screen.findByRole("dialog", { name: "Cancel invitation" });
  expect(within(ask).getByText("Cancel Backend round for Ana Popescu? The link stops working.")).toBeVisible();
  await userEvent.click(within(ask).getByRole("button", { name: "Cancel invitation" }));
  await vi.waitFor(() => expect(calls.at(-1)).toEqual({ method: "DELETE", url: "/api/invitations/i1" }));
  expect(calls[0]).toMatchObject({ method: "POST", url: "/api/invitations/i2/resend" });
});

it("deletes a candidate after confirming", async () => {
  const calls = setup({ candidates: [bob], respond: () => new Response(null, { status: 204 }) });
  await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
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
  await userEvent.click(await screen.findByRole("button", { name: "Edit" }));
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

  expect(await screen.findByRole("button", { name: "Backend round · In progress" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Sales round · Submitted · 14/20 · 2 attempts" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Old round · last score 9/20" })).toBeVisible();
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
  await userEvent.click(await screen.findByRole("button", { name: /Backend round/ }));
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
  await userEvent.click(await screen.findByRole("button", { name: /Backend round/ }));
  expect(screen.queryByRole("menuitem", { name: "Allow retake" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: /Sales round/ }));
  expect(screen.queryByRole("menuitem", { name: "Allow retake" })).toBeNull();
});

it("shows the status with the score for to review", async () => {
  const eve = candidate({
    id: "c5",
    name: "Eve Marin",
    email: "eve@example.test",
    invitations: [
      invitation({ id: "i1", projectId: "p1", projectName: "Backend round", state: "submitted", attempts: 1, retakesLeft: 0, score: { total: 7, max: 10, result: "ok" } }),
    ],
  });
  setup({ candidates: [eve] });
  const row = (await screen.findByText("Eve Marin")).closest("tr")!;
  expect(within(row).getByText("To review · 7/10")).toHaveAttribute("title", "Backend round: To review · 7/10");
});

it("the status filter narrows the table", async () => {
  const eve = candidate({
    id: "c5",
    name: "Eve Marin",
    email: "eve@example.test",
    invitations: [invitation({ id: "i1", projectId: "p1", projectName: "Backend round", state: "submitted", attempts: 1, retakesLeft: 0, decision: "advance" })],
  });
  setup({ candidates: [ana, bob, eve] });
  await screen.findByText("Ana Popescu");
  const filter = screen.getByRole("combobox", { name: "Filter by status" });
  expect(within(filter).getAllByRole("option").map((o) => o.textContent)).toEqual([
    "Any status", "In progress", "To review", "Expired", "Invited", "Advanced", "On hold", "Rejected", "Not invited",
  ]);

  await userEvent.selectOptions(filter, "Not invited");
  expect(screen.getByText("Bob Ionescu")).toBeVisible();
  expect(screen.queryByText("Ana Popescu")).toBeNull();

  await userEvent.selectOptions(filter, "Advanced");
  expect(screen.getByText("Eve Marin")).toBeVisible();
  expect(screen.queryByText("Bob Ionescu")).toBeNull();

  await userEvent.type(screen.getByRole("searchbox", { name: "Search candidates" }), "ana");
  expect(screen.queryByText("Eve Marin")).toBeNull();
  await userEvent.selectOptions(filter, "Any status");
  expect(screen.getByText("Ana Popescu")).toBeVisible();
});

it("delete by email asks and confirms", async () => {
  const calls = setup({
    candidates: [ana],
    respond: (c) => (c.method === "POST" && c.url === "/api/candidates/erase" ? json({ ok: true }) : undefined),
  });
  await screen.findByText("Ana Popescu");
  await userEvent.click(screen.getByRole("button", { name: "Delete by email" }));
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
  expect(within(dialog).getByRole("option", { name: "+25%" })).toBeVisible();
});
