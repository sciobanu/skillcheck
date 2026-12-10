import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ProjectDetail } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname + l.search}</span>;
}

const assessment = {
  title: "Java basics",
  description: "Short screening.",
  shuffleQuestions: true,
  totalTimeMinutes: 8,
  sections: [
    {
      id: "A",
      title: "Reading",
      timeLimitMinutes: 3,
      pickQuestions: 1,
      questions: [
        {
          id: "A1",
          title: "What does this print?",
          code: "if (x) {\n    y();\n}",
          type: "RADIO",
          options: ["1", "2"],
          correctAnswers: ["1"],
          points: 2,
          answerExplanation: "Because.",
        },
        { id: "A2", title: "Second pool question", type: "CHECKBOX", options: ["a", "b", "c"], correctAnswers: ["a", "b"], points: 2 },
      ],
    },
    {
      id: "B",
      title: "Design",
      questions: [{ id: "B1", title: "Pick one", type: "RADIO", options: ["x", "y"], correctAnswers: ["y"], points: 2 }],
    },
  ],
  hrOnly: { provisionalMinimumTotal: 3, minimumSectionPoints: { A: 1 } },
};

const detail = (over: Partial<ProjectDetail> = {}): ProjectDetail => ({
  id: "p1",
  name: "Backend round",
  description: "Spring round",
  welcome: "",
  status: "active",
  statusChangedAt: 1,
  suspendedAt: null,
  deletedAt: null,
  linkDays: 14,
  createdAt: 1,
  fileName: "java.json",
  uploadedAt: Date.UTC(2026, 11, 9, 10, 0),
  assessment: assessment as ProjectDetail["assessment"],
  ...over,
});

type Call = { method: string; url: string; body: unknown };

function setup(
  initial: ProjectDetail,
  routes: Record<string, (body: unknown) => Response> = {},
  path = `/app/projects/${initial.id}?tab=assessment`,
) {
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
        });
      if (url === "/api/projects" && method === "GET") return json([]);
      if (url === "/api/templates") return json([]);
      if (method === "GET" && url.endsWith("/evaluations"))
        return json({ project: { id: initial.id, name: initial.name, totalTimeMinutes: 8, sectionIds: ["A", "B"] }, rows: [] });
      if (method === "GET" && url.startsWith("/api/projects/")) return json({ ...initial, id: url.split("/").pop() });
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      const route = routes[`${method} ${url}`];
      return route ? route(body) : json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter
        initialEntries={[path]}
        future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
      >
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const fileInput = () => document.querySelector<HTMLInputElement>("input[type=file]")!;
const jsonFile = (content: string, name = "q.json") => new File([content], name, { type: "application/json" });

it("shows the file summary", async () => {
  setup(detail());

  expect(await screen.findByRole("heading", { name: "Backend round" })).toBeVisible();
  expect(screen.getByText("Spring round")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Java basics" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Download JSON" })).toBeVisible();
  expect(screen.getByText("Questions shuffled")).toBeVisible();
  expect(screen.getByText("Random question pools")).toBeVisible();
  expect(screen.queryByText("Options shuffled")).toBeNull();
  expect(screen.getByText("8 min")).toBeVisible();
  expect(screen.getByText((_, el) => el?.tagName === "DIV" && el.textContent === "Questions per candidate2from 3 in the file")).toBeVisible();
  expect(screen.getByText("java.json")).toBeVisible();
  const table = screen.getByRole("table");
  const [, rowA, rowB] = within(table).getAllByRole("row") as [HTMLElement, HTMLElement, HTMLElement];
  expect(rowA).toHaveTextContent("A · Reading");
  expect(within(rowA).getByText("1 of 2")).toBeVisible();
  expect(within(rowA).getByText("3 min")).toBeVisible();
  expect(rowB).toHaveTextContent("B · Design");
  expect(within(rowB).getByText("—")).toBeVisible();
  expect(screen.getByText("Thresholds (not shown to candidates)")).toBeVisible();
  expect(screen.getByText("Minimum total: 3 of 4 points")).toBeVisible();
  expect(screen.getByText("Replace the assessment")).toBeVisible();
});

it("opens on evaluations when a file exists", async () => {
  setup(detail(), {}, "/app/projects/p1");
  const tab = await screen.findByRole("tab", { name: "Evaluations" });
  expect(tab).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("tab", { name: "Assessment" })).toHaveAttribute("aria-selected", "false");
  expect(await screen.findByText("No candidates invited yet")).toBeVisible();
  expect(screen.queryByText("Download JSON")).toBeNull();

  await userEvent.click(screen.getByRole("tab", { name: "Assessment" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1?tab=assessment");
  expect(screen.getByRole("tab", { name: "Assessment" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByRole("button", { name: "Download JSON" })).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Evaluations" }));
  expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p1?tab=evaluations");
});

it("opens on the assessment without a file", async () => {
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }), {}, "/app/projects/p1");
  expect(await screen.findByRole("tab", { name: "Assessment" })).toHaveAttribute("aria-selected", "true");
  expect(screen.getByText("Upload the assessment")).toBeVisible();
  await userEvent.click(screen.getByRole("tab", { name: "Evaluations" }));
  expect(screen.getByText("Upload the assessment first")).toBeVisible();
});

it("shows only the upload zone when there is no file", async () => {
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }));
  expect(await screen.findByText("Upload the assessment")).toBeVisible();
  expect(screen.queryByText("Download JSON")).toBeNull();
});

it("upload shows JSON and validation errors", async () => {
  const calls = setup(detail(), {
    "PUT /api/projects/p1/assessment": () => json({ error: "This file can't be used", errors: ["Server says no.", "Server says no again."] }, 422),
  });
  await screen.findByRole("heading", { name: "Java basics" });

  await userEvent.upload(fileInput(), jsonFile("{nope"));
  expect(await screen.findByText(/This file is not valid JSON\./)).toBeVisible();

  const unknownKeys = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`k${i + 1}`, 1]));
  await userEvent.upload(fileInput(), jsonFile(JSON.stringify({ ...assessment, ...unknownKeys })));
  expect(await screen.findByText("This file can't be used")).toBeVisible();
  const alert = screen.getByRole("alert");
  expect(within(alert).getAllByRole("listitem")).toHaveLength(10);
  expect(within(alert).getByText("…and 2 more.")).toBeVisible();
  expect(calls).toEqual([]);

  await userEvent.upload(fileInput(), jsonFile(JSON.stringify(assessment)));
  expect(await screen.findByText("Server says no.")).toBeVisible();
  expect(screen.getByText("Server says no again.")).toBeVisible();
  expect(calls).toHaveLength(1);
});

it("refuses a file over 1 MB", async () => {
  const calls = setup(detail());
  await screen.findByRole("heading", { name: "Java basics" });
  await userEvent.upload(fileInput(), jsonFile("x".repeat(1_048_577)));
  expect(await screen.findByText("This file is too large. The limit is 1 MB.")).toBeVisible();
  expect(calls).toEqual([]);
});

it("uploads a valid file", async () => {
  const saved = detail({ fileName: "new.json", assessment: { ...assessment, title: "New title" } as ProjectDetail["assessment"] });
  const calls = setup(detail({ assessment: null, fileName: null, uploadedAt: null }), {
    "PUT /api/projects/p1/assessment": () => json(saved),
  });
  await screen.findByText("Upload the assessment");

  await userEvent.upload(fileInput(), jsonFile(JSON.stringify({ ...assessment, title: "New title" }), "new.json"));

  expect(await screen.findByText("Uploaded “New title”: 2 questions")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("Uploaded “New title”: 2 questions");
  expect(calls).toEqual([
    { method: "PUT", url: "/api/projects/p1/assessment", body: { fileName: "new.json", assessment: { ...assessment, title: "New title" } } },
  ]);
  expect(await screen.findByRole("heading", { name: "New title" })).toBeVisible();
});

it("edits a question", async () => {
  const calls = setup(detail(), {
    "PUT /api/projects/p1/questions/A1": () => json(detail()),
  });
  await userEvent.click(await screen.findByText("Questions and answers"));
  const item = screen.getByText("What does this print?").closest("li")!;
  expect(within(item).getByText("A1 · Single choice · 2 pts")).toBeVisible();
  await userEvent.click(within(item).getByRole("button", { name: "Edit" }));

  const dialog = await screen.findByRole("dialog", { name: "Edit question A1" });
  expect(within(dialog).getByText("Section A · Reading. Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored.",)).toBeVisible();
  const options = within(dialog).getByLabelText("Options, one per line. Start the correct ones with *");
  expect(options).toHaveValue("* 1\n2");
  await userEvent.clear(options);
  await userEvent.type(options, "* One{Enter}Two{Enter}* Three");
  await userEvent.click(within(dialog).getByRole("radio", { name: "Select all that apply" }));
  await userEvent.clear(within(dialog).getByLabelText("Points"));
  await userEvent.type(within(dialog).getByLabelText("Points"), "2");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save question" }));

  expect(await screen.findByText("Question A1 saved")).toBeVisible();
  expect(calls).toEqual([
    {
      method: "PUT",
      url: "/api/projects/p1/questions/A1",
      body: {
        title: "What does this print?",
        code: "if (x) {\n    y();\n}",
        type: "CHECKBOX",
        options: ["One", "Two", "Three"],
        correctAnswers: ["One", "Three"],
        points: 2,
        answerExplanation: "Because.",
      },
    },
  ]);
});

it("the question dialog says edits apply to later attempts only", async () => {
  setup(detail());
  await userEvent.click(await screen.findByText("Questions and answers"));
  const item = screen.getByText("Pick one").closest("li")!;
  await userEvent.click(within(item).getByRole("button", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit question B1" });
  expect(dialog).toHaveTextContent(
    "Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored.",
  );
  expect(dialog).not.toHaveTextContent("Candidates who already started");
});

it("refuses a question without a correct option", async () => {
  const calls = setup(detail());
  await userEvent.click(await screen.findByText("Questions and answers"));
  await userEvent.click(within(screen.getByText("Pick one").closest("li")!).getByRole("button", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit question B1" });
  const options = within(dialog).getByLabelText("Options, one per line. Start the correct ones with *");
  await userEvent.clear(options);
  await userEvent.type(options, "x{Enter}y");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save question" }));

  expect(await within(dialog).findByText("Mark at least one correct option with * at the start of its line.")).toBeVisible();
  expect(calls).toEqual([]);
});

it("shows engine messages for an invalid edit and the server's messages", async () => {
  const calls = setup(detail(), {
    "PUT /api/projects/p1/questions/B1": () => json({ error: "This file can't be used", errors: ["From the server."] }, 422),
  });
  await userEvent.click(await screen.findByText("Questions and answers"));
  await userEvent.click(within(screen.getByText("Pick one").closest("li")!).getByRole("button", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit question B1" });
  const options = within(dialog).getByLabelText("Options, one per line. Start the correct ones with *");

  await userEvent.clear(options);
  await userEvent.type(options, "* only");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save question" }));
  expect(await within(dialog).findByText(/needs at least two non-empty text "options"/)).toBeVisible();
  expect(calls).toEqual([]);

  await userEvent.clear(options);
  await userEvent.type(options, "* x{Enter}y");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save question" }));
  expect(await within(dialog).findByText("From the server.")).toBeVisible();
});

it("saves the project and archives it", async () => {
  const calls = setup(detail(), {
    "PATCH /api/projects/p1": (b) => json(detail({ ...(b as object) })),
    "POST /api/projects/p1/status": () => json(detail({ status: "archived" })),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  let dialog = await screen.findByRole("dialog", { name: "Edit project" });
  expect(within(dialog).getByLabelText("Name")).toHaveValue("Backend round");
  await userEvent.type(within(dialog).getByLabelText("Name"), " v2");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Project saved")).toBeVisible();
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { name: "Backend round v2", description: "Spring round", welcome: "" } });

  await userEvent.click(screen.getByRole("button", { name: "Edit project" }));
  dialog = await screen.findByRole("dialog", { name: "Edit project" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
  expect(await screen.findByText("Project archived")).toBeVisible();
  expect(calls[1]).toMatchObject({ method: "POST", url: "/api/projects/p1/status", body: { action: "archive" } });
});

it("sends the link expiry days", async () => {
  const calls = setup(detail(), {
    "PATCH /api/projects/p1": (b) => json(detail({ ...(b as object) })),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit project" });
  const days = within(dialog).getByLabelText("Links expire after (days)");
  expect(days).toHaveValue(14);
  await userEvent.clear(days);
  await userEvent.type(days, "30");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Project saved")).toBeVisible();
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { linkDays: 30 } });
});

it("reactivates an archived project", async () => {
  const calls = setup(detail({ status: "archived" }), {
    "POST /api/projects/p1/status": () => json(detail()),
  });
  expect(await screen.findByText("Archived")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Edit project" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Edit project" })).getByRole("button", { name: "Reactivate" }));
  expect(await screen.findByText("Project reactivated")).toBeVisible();
  expect(calls[0]).toMatchObject({ method: "POST", url: "/api/projects/p1/status", body: { action: "reactivate" } });
});

it("duplicates and opens the copy", async () => {
  const calls = setup(detail(), {
    "POST /api/projects/p1/duplicate": () => json(detail({ id: "p2", name: "Backend round (copy)" }), 201),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  await userEvent.click(within(await screen.findByRole("dialog", { name: "Edit project" })).getByRole("button", { name: "Duplicate" }));

  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p2"));
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/duplicate", body: undefined }]);
});

it("asks before deleting, then returns to the project list", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
  const calls = setup(detail(), { "DELETE /api/projects/p1": () => new Response(null, { status: 204 }) });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const del = () => within(screen.getByRole("dialog", { name: "Edit project" })).getByRole("button", { name: "Delete" });

  await userEvent.click(del());
  expect(confirm).toHaveBeenCalledWith("Delete “Backend round”? The project and its assessment will be deleted. Its invitations and results are deleted too.");
  expect(calls).toEqual([]);

  await userEvent.click(del());
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app$/));
  expect(await screen.findByText("Project deleted")).toBeVisible();
  expect(calls).toEqual([{ method: "DELETE", url: "/api/projects/p1", body: undefined }]);
  confirm.mockRestore();
});

it("a missing project shows the error and a way back", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", role: "owner", dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
        });
      if (url === "/api/projects") return json([]);
      if (url === "/api/templates") return json([]);
      return json({ error: "Not found." }, 404);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/projects/gone"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Not found.");
  const back = document.querySelector<HTMLAnchorElement>("a.back")!;
  expect(back).toHaveTextContent("Projects");
  await userEvent.click(back);
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app$/));
});

it("preview is offered when a file exists", async () => {
  setup(detail());
  const link = await screen.findByRole("link", { name: "Preview as candidate" });
  expect(link).toHaveAttribute("href", "/app/projects/p1/preview");
});

it("preview is not offered without a file", async () => {
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }));
  await screen.findByText("Upload the assessment");
  expect(screen.queryByRole("link", { name: "Preview as candidate" })).toBeNull();
});
