import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

it("previews, imports and shows each row's result", async () => {
  let listCalls = 0;
  let usageCalls = 0;
  let posted: unknown;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", isOwner: true, dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
        });
      if (url === "/api/usage") {
        usageCalls++;
        return json({ month: "2026-12", started: 0, cap: 25, reached: false, invitesSent: 0, inviteLimit: 100 });
      }
      if (url === "/api/candidates" && method === "GET") {
        listCalls++;
        return json([]);
      }
      if (url === "/api/projects") return json([]);
      if (url === "/api/candidates/import") {
        posted = JSON.parse(String(init?.body));
        return json({
          rows: [
            { line: 2, status: "created", errors: [], warnings: ['No project named "Nope".'], invited: 1 },
            { line: 3, status: "existing", errors: [], warnings: [], invited: 0 },
            { line: 4, status: "error", errors: ["Enter a valid email address."], warnings: [], invited: 0 },
          ],
        });
      }
      return json({ error: "unexpected " + method + " " + url }, 500);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/candidates"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  await userEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
  const dialog = await screen.findByRole("dialog", { name: "Import candidates" });
  expect(
    within(dialog).getByText("A header row with name and email, and optionally projects (names separated by |) and extra time (25, 50 or 100)."),
  ).toBeVisible();

  const csv = "name,email,projects,extra time\nAna,ana@example.test,Nope,25\nBob,bob@example.test,,\nCora,not-an-email,,\n";
  await userEvent.upload(within(dialog).getByLabelText("CSV file"), new File([csv], "people.csv", { type: "text/csv" }));

  expect(await within(dialog).findByRole("button", { name: "Import 3 candidates" })).toBeVisible();
  expect(within(dialog).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Row", "Name", "Email", "Projects", "Extra time"]);
  expect(within(dialog).getByText("Ana")).toBeVisible();

  const lists = listCalls;
  const usages = usageCalls;
  await userEvent.click(within(dialog).getByRole("button", { name: "Import 3 candidates" }));

  expect(await within(dialog).findByText("1 created, 1 already existed, 1 skipped. 1 invitation sent.")).toBeVisible();
  expect(posted).toEqual({
    rows: [
      { line: 2, name: "Ana", email: "ana@example.test", projects: ["Nope"], extraTime: "25" },
      { line: 3, name: "Bob", email: "bob@example.test", projects: [], extraTime: "" },
      { line: 4, name: "Cora", email: "not-an-email", projects: [], extraTime: "" },
    ],
  });
  expect(within(dialog).getByRole("columnheader", { name: "Result" })).toBeVisible();
  const row = (name: string) => within(dialog).getByText(name).closest("tr")!;
  expect(within(row("Ana")).getByText("created")).toHaveClass("ok");
  expect(within(row("Ana")).getByText('No project named "Nope".')).toHaveClass("warn");
  expect(within(row("Bob")).getByText("existing")).toBeVisible();
  expect(within(row("Cora")).getByText("Enter a valid email address.")).toHaveClass("fail");
  await vi.waitFor(() => expect(listCalls).toBeGreaterThan(lists));
  await vi.waitFor(() => expect(usageCalls).toBeGreaterThan(usages));
});

it("picking the same file again works after reading it", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/me")
        return json({
          user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
          workspaces: [{ id: "w1", name: "Acme", isOwner: true, dpaAccepted: true }],
          currentWorkspaceId: "w1",
          blockedOwned: [],
        });
      if (url === "/api/usage")
        return json({ month: "2026-12", started: 0, cap: 25, reached: false, invitesSent: 0, inviteLimit: 100 });
      return json([]);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/candidates"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await userEvent.click(await screen.findByRole("button", { name: "Import CSV" }));
  const input = within(await screen.findByRole("dialog", { name: "Import candidates" })).getByLabelText("CSV file") as HTMLInputElement;

  await userEvent.upload(input, new File(["name,email\nAna,ana@example.test\n"], "people.csv", { type: "text/csv" }));

  await screen.findByRole("button", { name: "Import 1 candidate" });
  expect(input.value).toBe("");
});
