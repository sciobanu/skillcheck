import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { Me } from "../src/api";
import { ChooseWorkspace } from "../src/pages/ChooseWorkspace";
import { SignIn } from "../src/pages/SignIn";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const me = (workspaces: Me["workspaces"]): Me => ({
  user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
  workspaces,
  currentWorkspaceId: workspaces[0]?.id ?? null,
  platformAdmin: false,
  blockedOwned: [],
  twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
});
const ACME = { id: "w1", name: "Acme", role: "owner" as const, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true };
const GLOBEX = { id: "w2", name: "Globex", role: "member" as const, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true };
const INITECH = { id: "w3", name: "Initech", role: "admin" as const, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true };

function Probe() {
  const l = useLocation();
  return <p data-testid="location">{l.pathname + l.search}</p>;
}

function renderAt(path: string) {
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/signin" element={<SignIn />} />
          <Route path="/choose" element={<ChooseWorkspace />} />
          <Route path="*" element={<p>App page</p>} />
        </Routes>
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function signInAs() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email"), "ada@example.test");
  await user.type(screen.getByLabelText("Password"), "correct horse battery");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
  return user;
}

it("someone in two organizations chooses one after signing in, then goes on to where they were heading", async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/auth/signin") return json({ ok: true });
    if (url === "/api/me") return json(me([ACME, GLOBEX, INITECH]));
    if (url === "/api/workspaces/current") return json({ ok: true });
    return json({ error: "unexpected " + url + " " + init?.method }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderAt("/signin?next=%2Fapp%2Fcandidates");

  const user = await signInAs();

  const list = await screen.findByRole("list", { name: "Organizations" });
  expect(screen.getByRole("heading", { name: "Choose an organization" })).toBeVisible();
  expect(within(list).getByRole("button", { name: /Acme.*Owner · last used/ })).toBeVisible();
  expect(within(list).getByRole("button", { name: /Initech.*Admin/ })).toBeVisible();
  await user.click(within(list).getByRole("button", { name: /Globex.*Member/ }));

  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/candidates$/));
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/workspaces/current",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ workspaceId: "w2" }) }),
  );
});

it("someone in one organization goes straight on after signing in", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url === "/api/auth/signin") return json({ ok: true });
      if (url === "/api/me") return json(me([ACME]));
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderAt("/signin?next=%2Fapp%2Fcandidates");

  await signInAs();

  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/candidates$/));
});

it("the chooser sends someone with one organization straight on", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json(me([ACME]))));
  renderAt("/choose?next=%2Fapp%2Fmembers");
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app\/members$/));
});

it("a signed-out visitor to the chooser is sent to sign in", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ error: "unauthenticated" }, 401)));
  renderAt("/choose");
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/signin$/));
});

it("the chooser refuses an outside next address", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json(me([ACME]))));
  renderAt("/choose?next=%2F%2Fevil.example");
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/app$/));
});
