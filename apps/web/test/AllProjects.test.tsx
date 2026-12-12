import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { chooseOption, renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ProjectDetail, ProjectSummary, Role } from "../src/api";

const NOW = new Date(2026, 11, 10, 12).getTime();
const DAY = 24 * 3600 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const java = { title: "Java basics", sectionCount: 1, questionCount: 18, fileQuestionCount: 20, points: 18, totalTimeMinutes: 20, pooled: true };

const summary = (over: Partial<ProjectSummary> & { id: string; name: string }): ProjectSummary => ({
  description: "",
  status: "draft",
  statusChangedAt: 1,
  deletedAt: null,
  candidateCount: 0,
  lastChangeAt: new Date(2026, 11, 2).getTime(),
  createdAt: 1,
  assessment: null,
  ...over,
});

const MIXED = [
  summary({ id: "p1", name: "Backend round", description: "Payments platform team", status: "active", candidateCount: 9, assessment: java }),
  summary({ id: "p2", name: "Ready one", status: "ready", assessment: java }),
  summary({ id: "p3", name: "Draft one", description: "Tilburg centre" }),
  summary({ id: "p4", name: "Paused one", status: "suspended", assessment: java }),
  summary({ id: "p5", name: "Old round", status: "archived", assessment: java }),
  summary({ id: "p6", name: "Gone round", status: "deleted", assessment: java, deletedAt: new Date(2026, 11, 1, 9).getTime() }),
  summary({ id: "p7", name: "Long gone", status: "deleted", deletedAt: NOW - 31 * DAY }),
];

const many = (n: number) => Array.from({ length: n }, (_, i) => summary({ id: `m${i + 1}`, name: `Project ${i + 1}`, status: "ready", assessment: java }));

function setup(projects: ProjectSummary[], role: Role = "owner") {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  let list = projects;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url === "/api/me")
      return json({
        user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
        workspaces: [{ id: "w1", name: "Acme", role, dpaAccepted: true }],
        currentWorkspaceId: "w1",
        blockedOwned: [],
        twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
      });
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "/api/projects" && method === "GET") return json(list);
    const m = /^\/api\/projects\/(\w+)\/status$/.exec(url);
    if (m && method === "POST") {
      const to = { activate: "active", suspend: "suspended", resume: "active", delete: "deleted", restore: "ready" }[
        JSON.parse(String(init!.body)).action as string
      ] as ProjectSummary["status"];
      list = list.map((p) => (p.id === m[1] ? { ...p, status: to } : p));
      return json({ id: m[1], status: to } as ProjectDetail);
    }
    return json({ error: "unexpected " + url }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/projects"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const foldControl = () => screen.getByRole("button", { name: "All projects" });
async function openList() {
  await screen.findByRole("heading", { name: /^Active/ });
  return screen.getByRole("table");
}
const rowsPerPage = (pages: HTMLElement) => within(pages).getByRole("combobox", { name: "Rows per page" });
const bodyRows = (table: HTMLElement) => within(table).getAllByRole("row").slice(1);
const rowOf = (name: string) => screen.getAllByRole("row").find((r) => r.textContent?.includes(name))!;

it("All projects is open by default and shows the total", async () => {
  setup(MIXED);
  await screen.findByRole("heading", { name: /^Active/ });

  expect(foldControl()).toHaveAttribute("aria-expanded", "true");
  expect(foldControl()).toHaveTextContent("All projects· 7");
  expect(foldControl()).toHaveTextContent("Every project in any state: drafts, ready, paused, archived and recently deleted.");
  expect(foldControl()).toHaveAccessibleDescription(
    "· 7 Every project in any state: drafts, ready, paused, archived and recently deleted.",
  );
  expect(screen.getByRole("table")).toBeVisible();
});

it("filters by state with counts", async () => {
  setup(MIXED);
  const table = await openList();

  expect(screen.getByRole("button", { name: "All 7" })).toHaveAttribute("aria-pressed", "true");
  for (const name of ["Draft 1", "Ready 1", "Active 1", "Suspended 1", "Archived 1", "Deleted 2"])
    expect(screen.getByRole("button", { name })).toHaveAttribute("aria-pressed", "false");
  expect(bodyRows(table)).toHaveLength(7);
  expect(within(table).getByRole("columnheader", { name: "Last change" })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Deleted 2" }));
  expect(screen.getByRole("button", { name: "Deleted 2" })).toHaveAttribute("aria-pressed", "true");
  expect(bodyRows(table).map((r) => within(r).getByRole("rowheader").textContent)).toEqual([
    expect.stringContaining("Gone round"),
    expect.stringContaining("Long gone"),
  ]);
});

it("search matches name and description", async () => {
  setup(MIXED);
  const table = await openList();

  await userEvent.type(screen.getByRole("searchbox", { name: "Search projects" }), "payments");
  expect(bodyRows(table)).toHaveLength(1);
  expect(within(table).getByRole("link", { name: "Backend round" })).toHaveAttribute("href", "/app/projects/p1");

  await userEvent.clear(screen.getByRole("searchbox", { name: "Search projects" }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search projects" }), "OLD R");
  expect(bodyRows(table)).toHaveLength(1);
  expect(within(table).getByText("Old round")).toBeVisible();
});

it("paginates 10 per page and changes page size", async () => {
  setup(many(23));
  const table = await openList();
  const pages = screen.getByRole("navigation", { name: "Pages of projects" });

  expect(bodyRows(table)).toHaveLength(10);
  expect(within(pages).getByText("1–10 of 23")).toBeVisible();
  expect(within(pages).getByRole("button", { name: "Previous page" })).toBeDisabled();
  expect(within(pages).getByRole("button", { name: "Page 1" })).toHaveAttribute("aria-current", "page");

  await userEvent.click(within(pages).getByRole("button", { name: "Next page" }));
  expect(within(pages).getByText("11–20 of 23")).toBeVisible();
  expect(within(table).getByText("Project 11")).toBeVisible();

  await userEvent.click(within(pages).getByRole("button", { name: "Page 3" }));
  expect(within(pages).getByText("21–23 of 23")).toBeVisible();
  expect(bodyRows(table)).toHaveLength(3);
  expect(within(pages).getByRole("button", { name: "Next page" })).toBeDisabled();

  await chooseOption(userEvent.setup(), rowsPerPage(pages), "25");
  expect(within(pages).getByText("1–23 of 23")).toBeVisible();
  expect(bodyRows(table)).toHaveLength(23);
});

it("more than 7 pages show first, last and the current page with its neighbours", async () => {
  setup(many(95));
  await openList();
  const pages = screen.getByRole("navigation", { name: "Pages of projects" });
  /** The page numbers shown (the gaps are the missing numbers). */
  const shownPages = () =>
    within(pages)
      .getAllByRole("button", { name: /^Page \d+$/ })
      .map((b) => b.textContent);

  expect(shownPages()).toEqual(["1", "2", "10"]);
  await userEvent.click(within(pages).getByRole("button", { name: "Page 2" }));
  expect(shownPages()).toEqual(["1", "2", "3", "10"]);
  await userEvent.click(within(pages).getByRole("button", { name: "Page 3" }));
  await userEvent.click(within(pages).getByRole("button", { name: "Page 4" }));
  await userEvent.click(within(pages).getByRole("button", { name: "Page 5" }));
  expect(shownPages()).toEqual(["1", "4", "5", "6", "10"]);
  expect(within(pages).getByRole("button", { name: "Page 5" })).toHaveAttribute("aria-current", "page");
  await userEvent.click(within(pages).getByRole("button", { name: "Page 10" }));
  expect(shownPages()).toEqual(["1", "9", "10"]);
  expect(within(pages).getByText("91–95 of 95")).toBeVisible();

  // Seven pages or fewer are all shown.
  await chooseOption(userEvent.setup(), rowsPerPage(pages), "25");
  expect(shownPages()).toEqual(["1", "2", "3", "4"]);
});

it("changing filter or search returns to page 1", async () => {
  setup(many(23));
  await openList();
  const pages = screen.getByRole("navigation", { name: "Pages of projects" });

  await userEvent.click(within(pages).getByRole("button", { name: "Page 3" }));
  await userEvent.click(screen.getByRole("button", { name: "Ready 23" }));
  expect(within(pages).getByText("1–10 of 23")).toBeVisible();

  await userEvent.click(within(pages).getByRole("button", { name: "Page 2" }));
  await userEvent.type(screen.getByRole("searchbox", { name: "Search projects" }), "Project");
  expect(within(pages).getByText("1–10 of 23")).toBeVisible();
});

it("admin sees the main action icon with its tooltip label", async () => {
  setup(MIXED, "admin");
  await openList();

  const activate = within(rowOf("Ready one")).getByRole("button", { name: "Activate Ready one" });
  expect(activate).toBeEnabled();
  await userEvent.hover(activate);
  await waitFor(() => expect(screen.getByRole("tooltip", { name: "Activate" })).toBeVisible());
  expect(within(rowOf("Paused one")).getByRole("button", { name: "Resume Paused one" })).toBeEnabled();
  expect(within(rowOf("Old round")).getByRole("button", { name: "Reactivate Old round" })).toBeEnabled();

  const items = async (name: string) => {
    await userEvent.click(screen.getByRole("button", { name: `More actions for ${name}` }));
    const labels = screen.getAllByRole("menuitem").map((i) => i.textContent);
    await userEvent.keyboard("{Escape}");
    return labels;
  };
  expect(within(rowOf("Backend round")).queryAllByRole("button", { name: /^(Activate|Resume|Reactivate|Restore) / })).toHaveLength(0);
  expect(await items("Backend round")).toEqual(["Suspend", "Archive"]);
  expect(await items("Ready one")).toEqual(["Delete"]);
  expect(await items("Draft one")).toEqual(["Delete"]);
  expect(await items("Paused one")).toEqual(["Archive", "Delete"]);
  expect(await items("Old round")).toEqual(["Delete"]);
  expect(screen.queryByRole("button", { name: "More actions for Gone round" })).toBeNull();
});

it("member sees no state actions", async () => {
  setup(MIXED, "member");
  const table = await openList();

  expect(within(table).queryAllByRole("button")).toHaveLength(0);
  expect(within(table).getByRole("link", { name: "Ready one" })).toBeVisible();
});

it("deleted row shows the erase date and Restore", async () => {
  setup(MIXED);
  await openList();

  const gone = rowOf("Gone round");
  expect(within(gone).queryByRole("link")).toBeNull();
  expect(within(gone).getByText("Erased for good on 31 Dec 2026")).toBeVisible();
  expect(within(gone).getByTestId("status")).toHaveAttribute("data-status", "deleted");
  const restore = within(gone).getByRole("button", { name: "Restore Gone round" });

  expect(within(rowOf("Long gone")).queryByRole("button")).toBeNull();
  expect(within(rowOf("Ready one")).getByTestId("status")).toHaveAttribute("data-status", "ready");
  expect(within(rowOf("Ready one")).getByText("18 questions · 20 min")).toBeVisible();
  expect(within(rowOf("Draft one")).getByText("Not uploaded yet")).toBeVisible();
  expect(within(rowOf("Backend round")).getByText("2 Dec 2026")).toBeVisible();

  await userEvent.click(restore);
  expect(await screen.findByText("Project restored")).toBeVisible();
});

it("activate calls the status endpoint and refreshes", async () => {
  const calls = setup(MIXED);
  await openList();

  await userEvent.click(screen.getByRole("button", { name: "Activate Ready one" }));
  expect(await screen.findByText("Project activated")).toBeVisible();
  expect(calls.filter((c) => c.method === "POST")).toEqual([
    { method: "POST", url: "/api/projects/p2/status", body: { action: "activate" } },
  ]);
  expect(await screen.findByRole("heading", { name: "Active · 2" })).toBeVisible();
  expect(calls.filter((c) => c.method === "GET" && c.url === "/api/projects")).toHaveLength(2);
});

it("suspend asks first, then calls the status endpoint", async () => {
  const calls = setup(MIXED);
  await openList();

  await userEvent.click(screen.getByRole("button", { name: "More actions for Backend round" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Suspend" }));
  const dialog = screen.getByRole("dialog", { name: "Suspend project" });
  expect(dialog).toHaveTextContent(
    "Suspend “Backend round”? New candidates can't start until you resume it. People already in the test can finish.",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(calls.filter((c) => c.method === "POST")).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "More actions for Backend round" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Suspend" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Suspend" }));
  expect(await screen.findByText("Project suspended")).toBeVisible();
  expect(calls.filter((c) => c.method === "POST")).toEqual([
    { method: "POST", url: "/api/projects/p1/status", body: { action: "suspend" } },
  ]);
});

it("delete asks with the restore window", async () => {
  setup(MIXED);
  await openList();

  await userEvent.click(screen.getByRole("button", { name: "More actions for Draft one" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = screen.getByRole("dialog", { name: "Delete project" });
  expect(dialog).toHaveTextContent(
    "Delete “Draft one”? You can restore it for 30 days. After that the project and its candidates' results are erased.",
  );
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(await screen.findByText("Project deleted. You can restore it for 30 days.")).toBeVisible();
});
