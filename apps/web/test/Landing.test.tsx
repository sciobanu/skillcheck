import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Me } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname}</span>;
}

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("the landing page shows the headline, the early-access note and both calls to action", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  renderAt("/");

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/timed skill assessments/i);
  expect(screen.getAllByText(/free during early access/i)[0]).toBeVisible();
  expect(screen.getByText(/25 candidates/i, { selector: "#pricing *" })).toBeVisible();

  const signUps = screen.getAllByRole("link", { name: "Sign up free" });
  expect(signUps.length).toBeGreaterThanOrEqual(2);
  for (const a of signUps) expect(a).toHaveAttribute("href", "/signup");
  const signIns = screen.getAllByRole("link", { name: "Sign in" });
  for (const a of signIns) expect(a).toHaveAttribute("href", "/signin");

  const header = screen.getByRole("banner");
  expect(within(header).getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", "/signup");
  expect(within(header).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/signin");

  // The landing page needs no API.
  expect(fetchMock).not.toHaveBeenCalled();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/);
});

it("the illustrations have text alternatives", () => {
  vi.stubGlobal("fetch", vi.fn());
  renderAt("/");

  for (const img of screen.getAllByRole("img")) expect(img).toHaveAccessibleName();
});

it("/app still opens the app, and unknown paths still go there", async () => {
  const me: Me = {
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [{ id: "w1", name: "Acme", isOwner: true, privacyNotice: "" }],
    currentWorkspaceId: "w1",
    platformAdmin: false,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/me") return json(me);
      if (url === "/api/projects" || url === "/api/templates") return json([]);
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderAt("/somewhere-else");

  expect(await screen.findByRole("navigation", { name: "Main" })).toBeVisible();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app$/);
  expect(screen.queryByText(/free during early access/i)).toBeNull();
});
