import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ProjectDetail } from "../src/api";
import { DRAW_MS, STEP_MS } from "../src/pages/projects/UploadZone";
import { drawSvg } from "../src/ui/svgDataUrl";

// The test browser can't draw pictures: each test says what drawing gives.
vi.mock("../src/ui/svgDataUrl", async (load) => ({ ...(await load<object>()), drawSvg: vi.fn() }));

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
  uploadedBy: "Fay Owner",
  assessment: assessment as ProjectDetail["assessment"],
  ...over,
});

type Call = { method: string; url: string; body: unknown };

function setup(
  initial: ProjectDetail,
  routes: Record<string, (body: unknown) => Response> = {},
  path = `/app/projects/${initial.id}?tab=assessment`,
  role = "owner",
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", role, dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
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
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter
        initialEntries={[path]}
       
      >
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const OPEN = "More project actions";
/** The status region (live region) that holds this text. */
const notice = (text: RegExp) => screen.getAllByRole("status").find((el) => text.test(el.textContent ?? ""));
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

it("refuses a file over 200 KB", async () => {
  const calls = setup(detail());
  await screen.findByRole("heading", { name: "Java basics" });
  await userEvent.upload(fileInput(), jsonFile("x".repeat(200 * 1024 + 1)));
  expect(await screen.findByText("This file is too large. The limit is 200 KB.")).toBeVisible();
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
  expect(notice(/^Uploaded “New title”: 2 questions$/)).toBeVisible();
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
  await waitFor(() => expect(within(item).getByText("A1 · Single choice · 2 pts")).toBeVisible());
  await userEvent.click(await within(item).findByRole("button", { name: "Edit" }));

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
  await userEvent.click(await within(item).findByRole("button", { name: "Edit" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit question B1" });
  expect(dialog).toHaveTextContent(
    "Changes apply to attempts that start after you save. Attempts already started or submitted keep the version they started with and are not re-scored.",
  );
  expect(dialog).not.toHaveTextContent("Candidates who already started");
});

it("refuses a question without a correct option", async () => {
  const calls = setup(detail());
  await userEvent.click(await screen.findByText("Questions and answers"));
  await userEvent.click(await within(screen.getByText("Pick one").closest("li")!).findByRole("button", { name: "Edit" }));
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
  await userEvent.click(await within(screen.getByText("Pick one").closest("li")!).findByRole("button", { name: "Edit" }));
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

it("saves the project", async () => {
  const calls = setup(detail(), {
    "PATCH /api/projects/p1": (b) => json(detail({ ...(b as object) })),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit project" });
  expect(within(dialog).getByLabelText("Name")).toHaveValue("Backend round");
  await userEvent.type(within(dialog).getByLabelText("Name"), " v2");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Project saved")).toBeVisible();
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { name: "Backend round v2", description: "Spring round", welcome: "" } });
});

it("sends the link expiry days", async () => {
  const calls = setup(detail(), {
    "PATCH /api/projects/p1": (b) => json(detail({ ...(b as object) })),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit project" });
  const days = within(dialog).getByLabelText("Links expire after (days)");
  expect(days).toHaveValue("14");
  await userEvent.clear(days);
  await userEvent.type(days, "30");
  await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Project saved")).toBeVisible();
  expect(calls[0]).toMatchObject({ method: "PATCH", body: { linkDays: 30 } });
});

it("refuses link expiry days outside 1 to 90 instead of clamping them", async () => {
  const calls = setup(detail(), {
    "PATCH /api/projects/p1": (b) => json(detail({ ...(b as object) })),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit project" });
  const days = within(dialog).getByLabelText("Links expire after (days)");
  for (const value of ["100", "0"]) {
    await userEvent.clear(days);
    await userEvent.type(days, value);
    await userEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Links expire after 1 to 90 days.")).toBeVisible();
    expect(days).toHaveValue(value);
  }
  expect(calls).toEqual([]);
});

it("reactivates an archived project", async () => {
  const calls = setup(detail({ status: "archived" }), {
    "POST /api/projects/p1/status": () => json(detail()),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Reactivate" }));
  expect(await screen.findByText("Project reactivated")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/status", body: { action: "reactivate" } }]);
  expect(await screen.findByRole("button", { name: "Edit project" })).toBeVisible();
});

it("duplicates and opens the copy", async () => {
  const calls = setup(detail(), {
    "POST /api/projects/p1/duplicate": () => json(detail({ id: "p2", name: "Backend round (copy)" }), 201),
  });
  await userEvent.click(await screen.findByRole("button", { name: OPEN }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));

  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/app/projects/p2"));
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/duplicate", body: undefined }]);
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
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (url === "/api/projects") return json([]);
      if (url === "/api/templates") return json([]);
      return json({ error: "Not found." }, 404);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/projects/gone"]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  expect(await screen.findByRole("alert")).toHaveTextContent("Not found.");
  const back = within(screen.getByRole("main")).getByRole("link", { name: "Projects" });
  await userEvent.click(back);
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/projects$/));
});

it("preview is offered when a file exists", async () => {
  setup(detail());
  const link = await screen.findByRole("link", { name: "Preview test" });
  expect(link).toHaveAttribute("href", "/app/projects/p1/preview");
});

it("only the open tab is mounted", async () => {
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }));
  await screen.findByRole("tab", { name: "Assessment", selected: true });
  expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
  expect(screen.queryByText("Upload the assessment first")).toBeNull();
});

it("preview is not offered without a file", async () => {
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }));
  await screen.findByText("Upload the assessment");
  expect(screen.queryByRole("link", { name: "Preview test" })).toBeNull();
});

const menuNames = () => within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent);

it("shows the state chip next to the name", async () => {
  setup(detail({ status: "active" }));
  await screen.findByRole("heading", { name: "Backend round" });
  const state = screen.getByTestId("project-state");
  expect(state).toHaveAttribute("data-status", "active");
  expect(state).toHaveTextContent("Active");
});

it("draft shows the upload banner", async () => {
  setup(detail({ status: "draft", assessment: null, fileName: null, uploadedAt: null }));
  await screen.findByRole("heading", { name: "Backend round" });
  expect(screen.getByText("Upload an assessment on the Assessment tab to get this project ready.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Activate" })).toBeNull();
});

it("a draft that already has an assessment shows Activate", async () => {
  setup(detail({ status: "draft" }));
  expect(await screen.findByRole("button", { name: "Activate" })).toBeVisible();
});

it("the state banner is not a live region; the notice is", async () => {
  setup(detail({ status: "ready" }));
  const banner = await screen.findByText(/The assessment is uploaded and checked/);
  expect(banner.closest("[role=alert]")).toBeNull();
  // The notice's live region is there before any notice (the toast region is the other status and has aria-live).
  expect(screen.getAllByRole("status").find((el) => !el.hasAttribute("aria-live"))).toBeEmptyDOMElement();
});

it("ready shows Activate and the ready banner", async () => {
  const calls = setup(detail({ status: "ready" }), {
    "POST /api/projects/p1/status": () => json(detail({ status: "active" })),
  });
  expect(await screen.findByText("The assessment is uploaded and checked. Preview it, then activate the project to start inviting candidates.")).toBeVisible();
  expect(screen.getByRole("link", { name: "Preview test" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Activate" }));
  expect(await screen.findByText("Project activated")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/status", body: { action: "activate" } }]);
  await waitFor(() => expect(screen.queryByText(/The assessment is uploaded and checked/)).toBeNull());
});

it("suspended shows Resume and the suspended banner", async () => {
  setup(detail({ status: "suspended", suspendedAt: Date.UTC(2026, 11, 5, 9, 0) }));
  expect(
    await screen.findByText(
      "Suspended on 5 Dec 2026. Candidates who open their link see that the test is paused; anyone already in the test can finish. Link expiry is paused too: on Resume, links get back the days they lost.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Edit project" })).toBeVisible();
});

it("archived is read-only and shows Reactivate", async () => {
  setup(detail({ status: "archived", statusChangedAt: Date.UTC(2026, 11, 7, 9, 0) }));
  expect(
    await screen.findByText(
      "Archived on 7 Dec 2026. Results stay readable; candidate links are closed. Reactivate the project to invite candidates again.",
    ),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "Reactivate" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Edit project" })).toBeNull();
  expect(screen.queryByText("Replace the assessment")).toBeNull();
  expect(fileInput()).toBeNull();
  expect(screen.queryByRole("button", { name: /How to create an assessment/ })).toBeNull();
  await userEvent.click(screen.getByText("Questions and answers"));
  await waitFor(() => expect(screen.getByText("What does this print?")).toBeVisible());
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
});

it("active menu has Suspend, Archive, Duplicate and a disabled Delete with its hint", async () => {
  setup(detail());
  await userEvent.click(await screen.findByRole("button", { name: OPEN }));
  expect(menuNames()).toEqual(["Suspend", "Archive", "Duplicate", "DeleteSuspend or archive the project first."]);
  const del = screen.getByRole("menuitem", { name: "Delete" });
  expect(del).toBeDisabled();
  expect(del).toHaveAccessibleDescription("Suspend or archive the project first.");
  expect(screen.queryByRole("button", { name: "Activate" })).toBeNull();
});

it("suspending from the menu asks first, then shows the banner", async () => {
  const calls = setup(detail(), {
    "POST /api/projects/p1/status": () => json(detail({ status: "suspended", suspendedAt: Date.UTC(2026, 11, 5) })),
  });
  await userEvent.click(await screen.findByRole("button", { name: OPEN }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Suspend" }));
  const dialog = await screen.findByRole("dialog", { name: "Suspend project" });
  expect(dialog).toHaveTextContent("Suspend “Backend round”? New candidates can't start until you resume it. People already in the test can finish.");
  expect(calls).toEqual([]);
  await userEvent.click(within(dialog).getByRole("button", { name: "Suspend" }));
  expect(await screen.findByText("Project suspended")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/status", body: { action: "suspend" } }]);
  expect(await screen.findByText(/^Suspended on 5 Dec 2026\./)).toBeVisible();
});

it("deleting from the menu goes back to the projects with a notice", async () => {
  const calls = setup(detail({ status: "archived" }), {
    "POST /api/projects/p1/status": () => json(detail({ status: "deleted", deletedAt: 5 })),
  });
  await userEvent.click(await screen.findByRole("button", { name: OPEN }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete project" });
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/projects$/));
  expect(calls).toEqual([{ method: "POST", url: "/api/projects/p1/status", body: { action: "delete" } }]);
  expect(await screen.findByText("Project deleted. You can restore it for 30 days.")).toBeVisible();
});

it("member sees Duplicate only", async () => {
  setup(detail({ status: "suspended", suspendedAt: 1 }), {}, "/app/projects/p1?tab=assessment", "member");
  await userEvent.click(await screen.findByRole("button", { name: OPEN }));
  expect(menuNames()).toEqual(["Duplicate"]);
  expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
});

it("the AI guide has three steps, no Copy, the ChatGPT tip, and shows who uploaded the file and when", async () => {
  setup(detail());
  await userEvent.click(await screen.findByRole("button", { name: /Create your assessment with AI/ }));
  const guide = document.getElementById("aiguide")!;
  expect(within(guide).getAllByTestId("guide-step-title").map((b) => b.textContent)).toEqual([
    "Download the prompt",
    "Drop it into your AI chat",
    "Upload the file it makes",
  ]);
  expect(await within(guide).findByRole("button", { name: "Download" })).toBeVisible();
  expect(within(guide).getByRole("button", { name: "View" })).toBeVisible();
  expect(within(guide).queryByRole("button", { name: "Copy" })).toBeNull();
  expect(within(within(guide).getByRole("list", { name: "For example" })).getAllByRole("listitem").map((l) => l.textContent)).toEqual([
    "ChatGPT",
    "Claude",
    "Gemini",
  ]);
  expect(guide).toHaveTextContent("Tip: ChatGPT handles charts and drawings best in the chat.");
  // Step 3 and the assessment card: the uploader and the time, without seconds.
  const line = /^Uploaded by Fay Owner at \D*\d{1,2}\D+2026\D+\d{1,2}:\d{2}( [AP]M)?$/;
  expect(within(guide).getByText("java.json")).toBeVisible();
  expect(within(guide).getByText(line)).toBeVisible();
  expect(screen.getAllByText(line)).toHaveLength(2);
});

it("files from before the uploader was recorded show only when they were uploaded", async () => {
  setup(detail({ uploadedBy: null }));
  await screen.findByRole("heading", { name: "Java basics" });
  expect(screen.getByText(/^Uploaded at .*2026/)).toBeVisible();
  expect(screen.queryByText(/Uploaded by/)).toBeNull();
});

it("the edit dialog no longer holds archive, delete or duplicate", async () => {
  setup(detail());
  await userEvent.click(await screen.findByRole("button", { name: "Edit project" }));
  const dialog = await screen.findByRole("dialog", { name: "Edit project" });
  for (const name of ["Delete", "Archive", "Duplicate"]) expect(within(dialog).queryByRole("button", { name })).toBeNull();
});

it("the upload dialog shows the steps while checking, then the summary of the saved file", async () => {
  const saved = detail({ fileName: "new.json", assessment: { ...assessment, title: "New title" } as ProjectDetail["assessment"] });
  setup(detail({ assessment: null, fileName: null, uploadedAt: null }), { "PUT /api/projects/p1/assessment": () => json(saved) });
  await screen.findByText("Upload the assessment");

  await userEvent.upload(fileInput(), jsonFile(JSON.stringify({ ...assessment, title: "New title" }), "new.json"));
  const checking = await screen.findByRole("dialog", { name: "Checking your file" });
  expect(within(checking).getByText("new.json")).toBeVisible();
  expect(within(checking).getByRole("status")).toHaveTextContent("Reading the file: in progress");

  const ready = await screen.findByRole("dialog", { name: "Your assessment is ready" });
  expect(within(ready).getByText("New title")).toBeVisible();
  expect(within(ready).getAllByRole("listitem").map((l) => l.textContent)).toEqual([
    "2 sections",
    "2 questions per candidate",
    "4 points",
    "8 min",
    "Reading the file: done",
    "Checking questions, answers and points: done",
    "Saving the assessment: done",
  ]);
  expect(within(ready).getByText("Review it as a candidate before you share it.")).toBeVisible();
  // The first file doesn't move the page to Evaluations (that would close the dialog).
  expect(screen.getByRole("tab", { name: "Assessment" })).toHaveAttribute("aria-selected", "true");
  expect(within(ready).getByRole("link", { name: "Preview test" })).toHaveAttribute("href", "/app/projects/p1/preview");
  // The primary action has the focus, not the first button of the dialog.
  await waitFor(() => expect(within(ready).getByRole("link", { name: "Preview test" })).toHaveFocus());
  await userEvent.click(within(ready).getByRole("button", { name: "Later" }));
  expect(screen.queryByRole("dialog", { name: "Your assessment is ready" })).toBeNull();
});

it("the upload dialog shows which step failed and offers another file", async () => {
  setup(detail());
  await screen.findByRole("heading", { name: "Java basics" });
  await userEvent.upload(fileInput(), jsonFile(JSON.stringify({ ...assessment, extra: 1 }), "bad.json"));
  const failed = await screen.findByRole("dialog", { name: "This file can't be used" });
  const steps = within(failed).getAllByRole("listitem");
  expect(steps.filter((l) => l.dataset.step === "fail")).toHaveLength(1);
  expect(steps[1]).toHaveAttribute("data-step", "fail");
  expect(steps[1]).toHaveTextContent("Checking questions, answers and points: failed");
  expect(steps[0]).toHaveAttribute("data-step", "done");
  expect(steps[0]).toHaveTextContent("Reading the file: done");
  expect(steps[2]).toHaveAttribute("data-step", "todo");
  expect(within(within(failed).getByRole("alert")).getByText("1 problem to fix")).toBeVisible();
  expect(within(failed).getByText('Unknown top-level key "extra".')).toBeVisible();

  await waitFor(() => expect(within(failed).getByRole("button", { name: "Choose another file" })).toHaveFocus());
  const click = vi.spyOn(fileInput(), "click").mockImplementation(() => undefined);
  await userEvent.click(within(failed).getByRole("button", { name: "Choose another file" }));
  expect(click).toHaveBeenCalled();
  expect(screen.queryByRole("dialog", { name: "This file can't be used" })).toBeNull();
});

/** The fixture with a drawing on both questions of the pool in section A. */
const drawn = () => {
  const a = structuredClone(assessment);
  for (const [i, q] of (a.sections[0]!.questions as Record<string, unknown>[]).entries()) {
    q.figure = { type: "svg", svg: `<svg viewBox="0 0 100 50"><text x="5" y="30">Drawing ${i + 1}</text></svg>`, alt: `Drawing ${i + 1}.` };
  }
  return a;
};

it("the upload dialog draws every drawing, pool questions included, before saving", async () => {
  vi.mocked(drawSvg).mockResolvedValue({ dataUrl: "data:image/png;base64,AAAA", width: 1200, height: 600 });
  const saved = detail({ fileName: "pics.json", assessment: drawn() as unknown as ProjectDetail["assessment"] });
  const calls = setup(detail({ assessment: null, fileName: null, uploadedAt: null }), { "PUT /api/projects/p1/assessment": () => json(saved) });
  await screen.findByText("Upload the assessment");
  const began = Date.now();
  await userEvent.upload(fileInput(), jsonFile(JSON.stringify(drawn()), "pics.json"));
  const preview = await screen.findByText("Drawing 1 of 2 · Question A1");
  // The preview shows the drawing itself, as candidates see it.
  expect(preview.closest("figure")!.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml;.*Drawing%201/);

  const ready = await screen.findByRole("dialog", { name: "Your assessment is ready" });
  // Each drawing stays on screen at least DRAW_MS, after the read and check steps.
  expect(Date.now() - began).toBeGreaterThanOrEqual(2 * STEP_MS + 2 * DRAW_MS);
  const steps = within(ready).getAllByRole("listitem").filter((l) => l.hasAttribute("data-step"));
  expect(steps.map((l) => l.textContent)).toEqual([
    "Reading the file: done",
    "Checking questions, answers and points: done",
    "Checking the visuals: done",
    "Saving the assessment: done",
  ]);
  for (const l of steps) expect(l).toHaveAttribute("data-step", "done");
  expect(vi.mocked(drawSvg).mock.calls.map(([svg]) => svg)).toEqual([
    expect.stringContaining("Drawing 1"),
    expect.stringContaining("Drawing 2"),
  ]);
  expect(calls.some((c) => c.method === "PUT")).toBe(true);
});

it("a file with a drawing that can't be drawn is refused as not compatible, and isn't saved", async () => {
  vi.mocked(drawSvg).mockImplementation(async (svg) => (svg.includes("Drawing 2") ? null : { dataUrl: "data:image/png;base64,AAAA", width: 1, height: 1 }));
  const calls = setup(detail({ assessment: null, fileName: null, uploadedAt: null }));
  await screen.findByText("Upload the assessment");
  await userEvent.upload(fileInput(), jsonFile(JSON.stringify(drawn()), "pics.json"));

  const failed = await screen.findByRole("dialog", { name: "This file can't be used" });
  expect(failed.querySelector("[data-step=fail]")).toHaveTextContent("Checking the visuals: failed");
  const alert = within(failed).getByRole("alert");
  expect(alert).toHaveTextContent("This test is not compatible with Vettora: some drawings can't be shown on this platform.");
  expect(within(alert).getByText("1 problem to fix")).toBeVisible();
  expect(within(alert).getByText("Question A2: the drawing can't be shown.")).toBeVisible();
  expect(calls.some((c) => c.method === "PUT")).toBe(false);
});
