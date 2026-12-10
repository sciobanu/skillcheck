import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { PlatformCompany } from "../src/api";

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.stubGlobal("confirm", vi.fn(() => true));
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const company = (over: Partial<PlatformCompany> & { id: string; name: string }): PlatformCompany => ({
  ownerEmail: null,
  createdAt: Date.UTC(2026, 10, 3),
  month: "2026-12",
  started: 0,
  cap: 25,
  invitesSent: 0,
  inviteLimit: 250,
  blocked: false,
  deleted: false,
  ...over,
});
const acme = company({ id: "w1", name: "Acme", ownerEmail: "ada@example.test", started: 12, invitesSent: 40 });
const globex = company({ id: "w2", name: "Globex", ownerEmail: "gina@example.test", started: 25, invitesSent: 250 });

type Call = { method: string; url: string };

function setup(companies: PlatformCompany[], platformAdmin = true) {
  const calls: Call[] = [];
  let list = companies;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ops", email: "ops@example.test", emailVerified: true },
          workspaces: [{ id: "w0", name: "Vettora Ops", isOwner: true, dpaAccepted: true }],
          currentWorkspaceId: "w0",
          platformAdmin,
        });
      if (url === "/api/projects") return json([]);
      if (url === "/api/usage") return json({ month: "2026-12", started: 0, cap: 25, reached: false, invitesSent: 0, inviteLimit: 250 });
      if (method === "GET" && url === "/api/platform/companies")
        return platformAdmin ? json(list) : json({ error: "Not allowed." }, 403);
      calls.push({ method, url });
      if (method === "POST" && url === "/api/platform/companies/w2/reset") {
        const reset = { ...globex, started: 0, invitesSent: 0 };
        list = list.map((c) => (c.id === "w2" ? reset : c));
        return json(reset);
      }
      const action = /^\/api\/platform\/companies\/(\w+)\/(block|unblock)$/.exec(url);
      if (method === "POST" && action) {
        const changed = { ...list.find((c) => c.id === action[1])!, blocked: action[2] === "block" };
        list = list.map((c) => (c.id === changed.id ? changed : c));
        return json(changed);
      }
      return json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/platform"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

it("lists companies", async () => {
  setup([acme, globex]);

  expect(await screen.findByRole("heading", { name: "Platform" })).toBeVisible();
  expect(screen.getByText("Every company on Vettora and its usage this month.")).toBeVisible();
  const row = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(row).getByText("gina@example.test")).toBeVisible();
  expect(within(row).getByText("25 / 25")).toBeVisible();
  expect(within(row).getByText("250 / 250")).toBeVisible();
  expect(within(row).getByRole("button", { name: "Reset" })).toBeEnabled();
  expect(within(screen.getByText("Acme").closest("tr")!).getByText("12 / 25")).toBeVisible();
  for (const h of ["Company", "Owner", "Created", "Candidates", "Emails"]) {
    expect(screen.getByRole("columnheader", { name: h })).toBeVisible();
  }
});

it("search filters", async () => {
  setup([acme, globex]);
  await screen.findByText("Acme");
  const search = screen.getByRole("searchbox", { name: "Search companies" });

  await userEvent.type(search, "glob");
  expect(screen.queryByText("Acme")).toBeNull();
  expect(screen.getByText("Globex")).toBeVisible();

  await userEvent.clear(search);
  await userEvent.type(search, "ADA@");
  expect(screen.getByText("Acme")).toBeVisible();
  expect(screen.queryByText("Globex")).toBeNull();
});

it("reset asks, calls the API and shows the status", async () => {
  const calls = setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Reset" }));

  expect(confirm).toHaveBeenCalledWith(
    "Reset Globex's counts for December 2026? Candidates started and invitation emails go back to 0.",
  );
  expect(await screen.findByText("Globex's counts were reset.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/reset" }]);
  expect(await within(screen.getByText("Globex").closest("tr")!).findByText("0 / 25")).toBeVisible();
});

it("reset does nothing when not confirmed", async () => {
  vi.stubGlobal("confirm", vi.fn(() => false));
  const calls = setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Reset" }));

  expect(calls).toEqual([]);
});

it("a company admin who opens the page by URL is sent to the app", async () => {
  setup([acme], false);

  expect(await screen.findByRole("heading", { name: "Projects" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Platform" })).toBeNull();
  expect(screen.queryByText("Not allowed.")).toBeNull();
});

it("a blocked company shows a Blocked chip and an Unblock button", async () => {
  setup([acme, { ...globex, blocked: true }]);
  const blocked = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(blocked).getByText("Blocked")).toBeVisible();
  expect(within(blocked).getByRole("button", { name: "Unblock" })).toBeEnabled();
  expect(within(blocked).queryByRole("button", { name: "Block" })).toBeNull();
  const active = screen.getByText("Acme").closest("tr")!;
  expect(within(active).queryByText("Blocked")).toBeNull();
  expect(within(active).getByRole("button", { name: "Block" })).toBeEnabled();
});

it("a deleted company shows a Deleted chip and can't be blocked", async () => {
  setup([acme, { ...globex, ownerEmail: null, deleted: true }]);
  const deleted = (await screen.findByText("Globex")).closest("tr")!;
  expect(within(deleted).getByText("Deleted")).toBeVisible();
  expect(within(deleted).queryByRole("button", { name: "Block" })).toBeNull();
  expect(within(deleted).queryByRole("button", { name: "Unblock" })).toBeNull();
  expect(within(screen.getByText("Acme").closest("tr")!).queryByText("Deleted")).toBeNull();
});

it("block asks for confirmation in a dialog, then blocks", async () => {
  const calls = setup([acme, globex]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Block" }));
  const dlg = screen.getByRole("dialog", { name: "Block Globex?" });
  expect(within(dlg).getByText(/No member of Globex can use it while it is blocked/)).toBeVisible();
  expect(calls).toEqual([]);

  // Cancel changes nothing.
  await userEvent.click(within(dlg).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls).toEqual([]);

  await userEvent.click(within(row).getByRole("button", { name: "Block" }));
  await userEvent.click(within(screen.getByRole("dialog", { name: "Block Globex?" })).getByRole("button", { name: "Block" }));

  expect(await screen.findByText("Globex is blocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/block" }]);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(await within(screen.getByText("Globex").closest("tr")!).findByText("Blocked")).toBeVisible();
});

it("unblock calls the API right away", async () => {
  const calls = setup([acme, { ...globex, blocked: true }]);
  const row = (await screen.findByText("Globex")).closest("tr")!;

  await userEvent.click(within(row).getByRole("button", { name: "Unblock" }));

  expect(await screen.findByText("Globex is unblocked.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", url: "/api/platform/companies/w2/unblock" }]);
  expect(await within(screen.getByText("Globex").closest("tr")!).findByRole("button", { name: "Block" })).toBeVisible();
});
