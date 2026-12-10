import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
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
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[{ pathname: "/app", state }]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return posts;
}

it("lists projects and hides archived ones until switched on", async () => {
  setup([
    summary({
      id: "p1",
      name: "Backend round",
      description: "Spring round",
      assessment: { title: "Java basics", sectionCount: 1, questionCount: 1, fileQuestionCount: 5, points: 3, totalTimeMinutes: 30, pooled: true },
    }),
    summary({ id: "p2", name: "Empty one" }),
    summary({ id: "p3", name: "Old round", status: "archived" }),
    summary({ id: "p4", name: "Gone round", status: "deleted", deletedAt: 2 }),
  ]);

  expect(await screen.findByText("Backend round")).toBeVisible();
  expect(screen.getByText("Spring round")).toBeVisible();
  expect(screen.getByText("Java basics")).toBeVisible();
  expect(screen.getByText("1 question")).toBeVisible();
  expect(screen.getByText((_, el) => el?.tagName === "SPAN" && el.textContent === "30 min")).toBeVisible();
  expect(screen.getByText("No assessment uploaded yet")).toBeVisible();
  expect(screen.queryByText("Old round")).toBeNull();

  await userEvent.click(screen.getByRole("checkbox", { name: "Show archived (1)" }));
  expect(screen.getByText("Old round")).toBeVisible();
  expect(screen.getByText("Archived")).toBeVisible();
  expect(screen.queryByText("Gone round")).toBeNull();
});

it("shows the empty state, without the templates on the page", async () => {
  setup([], [template({})]);

  expect(await screen.findByText("No projects yet")).toBeVisible();
  expect(
    screen.getByText("Choose New project to start from a template or upload your own assessment JSON, then assign candidates."),
  ).toBeVisible();
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText("Start from a template")).toBeNull();
});

it("new project dialog hides templates until \"Start from a template\" is expanded", async () => {
  setup([], [template({})]);
  await userEvent.click(await screen.findByRole("button", { name: "New project" }));

  const dialog = screen.getByRole("dialog", { name: "New project" });
  const toggle = await within(dialog).findByRole("button", { name: /Start from a template/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveTextContent("1 template");
  expect(within(dialog).queryByText("Customer support")).toBeNull();
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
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
