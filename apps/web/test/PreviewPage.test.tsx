import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { ProjectDetail } from "../src/api";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const assessment = {
  title: "Java basics",
  totalTimeMinutes: 8,
  sections: [
    {
      id: "A",
      title: "Reading",
      questions: [{ id: "A1", title: "Pick the first", type: "RADIO", options: ["one", "two"], correctAnswers: ["one"], points: 2 }],
    },
    {
      id: "B",
      title: "Design",
      questions: [{ id: "B1", title: "Pick the second", type: "RADIO", options: ["x", "y"], correctAnswers: ["y"], points: 3 }],
    },
  ],
};

const detail = (): ProjectDetail => ({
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
  assessment: assessment as ProjectDetail["assessment"],
});

function Probe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function setup() {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      urls.push(`${init?.method ?? "GET"} ${url}`);
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", role: "owner", dpaAccepted: true, privacyNotice: "Acme keeps your answers for six months." }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (url === "/api/projects/p1") return json(detail());
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/projects/p1/preview"]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return urls;
}

const BAR = "Preview. You see what candidates see. Nothing is saved.";

it("preview runs without the server and shows the result", async () => {
  const urls = setup();
  expect(await screen.findByRole("heading", { name: "Java basics" })).toBeVisible();
  expect(screen.getByText(BAR)).toBeVisible();

  // Begin works without ticking the consent box.
  await userEvent.click(screen.getByRole("button", { name: "Begin assessment" }));
  expect(await screen.findByRole("heading", { name: "Reading" })).toBeVisible();
  expect(screen.getByText(BAR)).toBeVisible();
  await userEvent.click(screen.getByRole("radio", { name: "one" }));
  await userEvent.click(screen.getByRole("button", { name: "Next section" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Next section" }));

  expect(await screen.findByRole("heading", { name: "Design" })).toBeVisible();
  await userEvent.click(screen.getByRole("radio", { name: "x" }));
  await userEvent.click(screen.getByRole("button", { name: "Submit assessment" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Submit" }));

  expect(await screen.findByRole("heading", { name: "Preview result" })).toBeVisible();
  expect(screen.getByText("2 / 5")).toBeVisible();
  expect(screen.getByText(/Time used/)).toBeVisible();
  expect(screen.getByText(BAR)).toBeVisible();
  expect(urls.filter((u) => u.includes("/api/take"))).toEqual([]);
  // Only the text-size preference may be stored; no answers under the candidate key.
  expect(Object.keys(localStorage).filter((k) => k.startsWith("vettora-answers"))).toEqual([]);

  await userEvent.click(screen.getByRole("button", { name: "Preview again" }));
  expect(await screen.findByRole("button", { name: "Begin assessment" })).toBeVisible();
});

it("the preview intro shows the workspace's privacy notice", async () => {
  setup();
  await screen.findByRole("heading", { name: "Java basics" });
  expect(screen.getByText("Acme keeps your answers for six months.")).toBeInTheDocument();
});

it("skip moves to the next section and finish now ends the preview", async () => {
  setup();
  await userEvent.click(await screen.findByRole("button", { name: "Begin assessment" }));
  expect(await screen.findByRole("heading", { name: "Reading" })).toBeVisible();
  expect(screen.queryByRole("button", { name: "Finish now" })).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Skip to next section" }));
  expect(await screen.findByRole("heading", { name: "Design" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Finish now" }));

  expect(await screen.findByRole("heading", { name: "Preview result" })).toBeVisible();
  expect(screen.getByText("0 / 5")).toBeVisible();
});

it("exit preview returns to the project", async () => {
  setup();
  await userEvent.click(await screen.findByRole("link", { name: "Exit preview" }));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/projects\/p1$/));
});
