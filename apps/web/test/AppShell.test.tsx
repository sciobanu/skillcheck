import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Me } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function setup(path: string, me: () => Me, onSwitch: (id: string) => void = () => {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/me") return json(me());
    if (url === "/api/members")
      return json([
        { userId: "u1", name: "Ada Owner", email: "ada@example.com", isOwner: true },
        { userId: "u2", name: "Bob Member", email: "bob@example.com", isOwner: false },
      ]);
    if (url === "/api/workspaces/current" && init?.method === "POST") {
      onSwitch((JSON.parse(String(init.body)) as { workspaceId: string }).workspaceId);
      return json({ ok: true });
    }
    return json({ error: "unexpected " + url }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const ws = (id: string, name: string, isOwner: boolean) => ({ id, name, isOwner });

it("owner sees members with owner actions, the invite form and the unverified banner", async () => {
  setup("/app/members", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: false },
    workspaces: [ws("w1", "Acme", true)],
    currentWorkspaceId: "w1",
  }));

  expect(await screen.findByText("Bob Member")).toBeVisible();
  expect(screen.getByText(/Verify your email/)).toBeVisible();
  expect(screen.getByRole("button", { name: "Remove" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Make owner" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Send invitation" })).toBeEnabled();
});

it("switches to the first workspace when the current one is not the user's", async () => {
  let current = "gone"; // the server keeps answering with this id until the switch request arrives
  const fetchMock = setup(
    "/app",
    () => ({
      user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
      workspaces: [ws("w1", "Acme", true), ws("w2", "Globex", false)],
      currentWorkspaceId: current,
    }),
    (id) => (current = id),
  );

  await vi.waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/workspaces/current",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ workspaceId: "w1" }) }),
    ),
  );
  expect(await screen.findByText("Projects come in the next release")).toBeVisible();
});
