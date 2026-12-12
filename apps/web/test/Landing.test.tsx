import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Me } from "../src/api";
import { Landing } from "../src/pages/landing/Landing";
import { renderWithTheme } from "./render";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname}</span>;
}

function renderAt(path: string) {
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const APP = "https://app.example.test";

it("the landing page shows the headline, the early-access note and both calls to action into the app", () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<Landing appUrl={APP} />);

  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/timed skill assessments/i);
  expect(screen.getAllByText(/free during early access/i)[0]).toBeVisible();
  expect(screen.getByText(/25 candidates/i, { selector: "#pricing *" })).toBeVisible();

  const signUps = screen.getAllByRole("link", { name: "Sign up free" });
  expect(signUps.length).toBeGreaterThanOrEqual(2);
  for (const a of signUps) expect(a).toHaveAttribute("href", `${APP}/signup`);
  const signIns = screen.getAllByRole("link", { name: "Sign in" });
  for (const a of signIns) expect(a).toHaveAttribute("href", `${APP}/signin`);

  const header = screen.getByRole("banner");
  expect(within(header).getByRole("link", { name: "Sign up free" })).toHaveAttribute("href", `${APP}/signup`);
  expect(within(header).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", `${APP}/signin`);
  expect(within(header).getByRole("link", { name: "Vettora" })).toHaveAttribute("href", "/");

  // The landing page needs no API.
  expect(fetchMock).not.toHaveBeenCalled();
});

it("the footer links the four legal pages", () => {
  vi.stubGlobal("fetch", vi.fn());
  render(<Landing appUrl={APP} />);

  const legal = within(screen.getByRole("contentinfo")).getByRole("list", { name: "Legal" });
  const links = within(legal).getAllByRole("link");
  expect(links.map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
    ["Privacy policy", "/privacy"],
    ["Terms of service", "/terms"],
    ["Data-processing agreement", "/dpa"],
    ["Sub-processors", "/subprocessors"],
  ]);
});

it("the illustrations have text alternatives", () => {
  vi.stubGlobal("fetch", vi.fn());
  render(<Landing appUrl={APP} />);

  for (const img of screen.getAllByRole("img")) expect(img).toHaveAccessibleName();
});

it.each(["/", "/somewhere-else"])("the app opens %s at /app, without the landing page", async (path) => {
  const me: Me = {
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [{ id: "w1", name: "Acme", role: "owner", privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true }],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/me") return json(me);
      if (url === "/api/projects" || url === "/api/templates") return json([]);
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderAt(path);

  expect(await screen.findByRole("navigation", { name: "Main" })).toBeVisible();
  expect(screen.getByTestId("location")).toHaveTextContent(/^\/app$/);
  expect(screen.queryByText(/free during early access/i)).toBeNull();
});

it("a signed-out visitor to / is sent to sign in", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ error: "unauthenticated" }, 401)));
  renderAt("/");

  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/signin$/));
});
