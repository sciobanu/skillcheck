import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ProjectDetail, ProjectSummary, TemplateSummary } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const location = useLocation();
  return (
    <>
      <span data-testid="location">{location.pathname}</span>
      <span data-testid="state">{JSON.stringify(location.state)}</span>
    </>
  );
}

const summary = (over: Partial<ProjectSummary> & { id: string; name: string }): ProjectSummary => ({
  description: "",
  status: "draft",
  statusChangedAt: 1,
  deletedAt: null,
  candidateCount: 0,
  lastChangeAt: 1,
  createdAt: 1,
  assessment: null,
  ...over,
});

const template = (over: Partial<TemplateSummary>): TemplateSummary => ({
  id: "customer-support",
  description: "For support agents.",
  title: "Customer support",
  sectionCount: 2,
  questionCount: 20,
  fileQuestionCount: 30,
  points: 40,
  totalTimeMinutes: 45,
  pooled: true,
  ...over,
});

const detail = (id: string, name: string): ProjectDetail => ({
  id,
  name,
  description: "",
  welcome: "",
  status: "draft",
  statusChangedAt: 1,
  suspendedAt: null,
  deletedAt: null,
  linkDays: 14,
  createdAt: 1,
  fileName: null,
  uploadedAt: null,
  uploadedBy: null,
  assessment: null,
});

function setup(projects: ProjectSummary[], templates: TemplateSummary[] = [], state?: unknown) {
  const posts: { url: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/me")
      return json({
        user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
        workspaces: [{ id: "w1", name: "Acme", role: "owner", dpaAccepted: true }],
        currentWorkspaceId: "w1",
        blockedOwned: [],
        twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
      });
    if (url === "/api/projects" && init?.method === "GET") return json(projects);
    if (url === "/api/templates") return json(templates);
    if (url === "/api/projects" && init?.method === "POST") {
      const body = JSON.parse(String(init.body));
      posts.push({ url, body });
      return json(detail("p9", body.name), 201);
    }
    if (url === "/api/projects/from-template" && init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return json(detail("p8", "Customer support"), 201);
    }
    if (url.startsWith("/api/projects/p")) return json(detail(url.split("/").pop()!, "Opened"));
    return json({ error: "unexpected " + url }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[{ pathname: "/app/projects", state }]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return posts;
}

const java = { title: "Java basics", sectionCount: 1, questionCount: 1, fileQuestionCount: 5, points: 3, totalTimeMinutes: 30, pooled: true };

it("only active projects are cards", async () => {
  setup([
    summary({ id: "p1", name: "Backend round", description: "Spring round", status: "active", candidateCount: 1, assessment: java }),
    summary({ id: "p2", name: "Empty one" }),
    summary({ id: "p3", name: "Old round", status: "archived", assessment: java }),
    summary({ id: "p4", name: "Gone round", status: "deleted", deletedAt: 2 }),
  ]);

  expect(await screen.findByRole("heading", { name: "Active · 1" })).toBeVisible();
  expect(screen.getByText("Open to candidates: you can invite people and they can take the test.")).toBeVisible();
  const card = screen.getByRole("button", { name: /^Backend round/ });
  expect(within(card).getByText("Spring round")).toBeVisible();
  expect(within(card).getByText("Java basics")).toBeVisible();
  expect(within(card).getByText("1 question")).toBeVisible();
  expect(within(card).getByText((_, el) => el?.tagName === "SPAN" && el.textContent === "30 min")).toBeVisible();
  expect(within(card).getByText((_, el) => el?.tagName === "SPAN" && el.textContent === "1 candidate")).toBeVisible();
  expect(screen.queryByRole("button", { name: /^Empty one/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Old round/ })).toBeNull();
  expect(screen.queryByRole("checkbox")).toBeNull();

  await userEvent.click(card);
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1"));
});

it("no active projects shows the hint", async () => {
  setup([summary({ id: "p2", name: "Empty one" })]);

  expect(await screen.findByText("No active projects. Activate a ready project from the list below.")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Active · 0" })).toBeVisible();
  expect(screen.queryByText("No projects yet")).toBeNull();
});

it("shows the empty state, without the templates on the page", async () => {
  setup([], [template({})]);

  expect(await screen.findByText("No projects yet")).toBeVisible();
  expect(
    screen.getByText("Choose New project to start from a template or upload your own assessment JSON, then assign candidates."),
  ).toBeVisible();
  expect(screen.queryByText("Start from a template")).toBeNull();
  expect(screen.queryByText(/All projects/)).toBeNull();
});

it("new project dialog hides templates until \"Start from a template\" is expanded", async () => {
  setup([], [template({})]);
  await userEvent.click(await screen.findByRole("button", { name: "New project" }));

  const dialog = screen.getByRole("dialog", { name: "New project" });
  const toggle = await within(dialog).findByRole("button", { name: /Start from a template/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveTextContent("1 template");
  // A closed Fold mounts its content lazily (React's Activity), so the closed state is "no Use button yet".
  expect(within(dialog).queryByRole("button", { name: "Use template Customer support" })).toBeNull();
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await within(dialog).findByRole("button", { name: "Use template Customer support" })).toBeVisible();
  expect(within(dialog).getByText("Customer support")).toBeVisible();
  expect(within(dialog).getByText("For support agents.")).toBeVisible();
  expect(within(dialog).getByText("20 questions · 45 min")).toBeVisible();
  expect(within(dialog).getByRole("heading", { name: "Or start with a blank project" })).toBeVisible();
  expect(within(dialog).getByLabelText("Name")).toBeVisible();
  expect(within(dialog).getByLabelText("Description (internal)")).toHaveAccessibleDescription(
    "Only members of your organization see this, never candidates.",
  );
});

it("creates a project and opens it", async () => {
  const posts = setup([]);
  await userEvent.click(await screen.findByRole("button", { name: "New project" }));
  await userEvent.type(screen.getByLabelText("Name"), "  Sales round ");
  await userEvent.type(screen.getByLabelText("Description (internal)"), " Internal ");
  await userEvent.type(screen.getByLabelText("Welcome message for candidates"), " Hello ");
  await userEvent.click(screen.getByRole("button", { name: "Create" }));

  expect(await screen.findByRole("heading", { name: "Opened" })).toBeVisible();
  expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p9");
  expect(posts).toEqual([{ url: "/api/projects", body: { name: "Sales round", description: "Internal", welcome: "Hello" } }]);
});

it("asks for a name", async () => {
  const posts = setup([]);
  await userEvent.click(await screen.findByRole("button", { name: "New project" }));
  await userEvent.type(screen.getByLabelText("Name"), "   ");
  await userEvent.click(screen.getByRole("button", { name: "Create" }));

  expect(await screen.findByText("Enter a project name.")).toBeVisible();
  expect(posts).toEqual([]);
});

it("uses a template", async () => {
  const posts = setup([], [template({})]);
  await userEvent.click(await screen.findByRole("button", { name: "New project" }));
  await userEvent.click(await screen.findByRole("button", { name: /Start from a template/ }));
  await userEvent.click(await screen.findByRole("button", { name: "Use template Customer support" }));

  expect(await screen.findByRole("heading", { name: "Opened" })).toBeVisible();
  expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p8");
  expect(posts).toEqual([{ url: "/api/projects/from-template", body: { templateId: "customer-support" } }]);
});

it("shows the deleted notice once and clears it from the history state", async () => {
  setup([], [], { notice: "Project deleted" });
  expect(await screen.findByText("Project deleted")).toBeVisible();
  await waitFor(() => expect(screen.getByTestId("state")).toHaveTextContent("null"));
  expect(screen.getByText("Project deleted")).toBeVisible();
});
