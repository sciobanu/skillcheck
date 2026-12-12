import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Me, Role } from "../src/api";
import { palette } from "../src/theme/palette";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function Probe() {
  const l = useLocation();
  return <span data-testid="location">{l.pathname + l.search}</span>;
}

function setup(
  path: string,
  me: () => Me | Response,
  onSwitch: (id: string) => void = () => {},
  resend: () => Response = () => json({ ok: true }, 202),
) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/me") {
      const m = me();
      return m instanceof Response ? m : json(m);
    }
    if (url === "/api/auth/verify/resend" && init?.method === "POST") return resend();
    if (url === "/api/auth/signout" && init?.method === "POST") return json({ ok: true });
    if (url === "/api/projects" || url === "/api/templates") return json([]);
    if (url === "/api/members/invitations") return json([]);
    if (url === "/api/members")
      return json([
        { userId: "u1", name: "Ada Owner", email: "ada@example.com", role: "owner", joinedAt: "2026-11-03T09:00:00Z" },
        { userId: "u2", name: "Bob Member", email: "bob@example.com", role: "member", joinedAt: "2026-12-02T09:00:00Z" },
      ]);
    if (url === "/api/workspaces/current" && init?.method === "POST") {
      onSwitch((JSON.parse(String(init.body)) as { workspaceId: string }).workspaceId);
      return json({ ok: true });
    }
    return json({ error: "unexpected " + url }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
        <Probe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const ws = (id: string, name: string, owner: boolean) => ({
  id,
  name,
  role: (owner ? "owner" : "member") as Role,
  privacyNotice: "",
  brandColor: "#0b57d0",
  logoUrl: null as string | null,
  dpaAccepted: true,
});

it("owner sees members with owner actions and the invite button", async () => {
  setup("/app/members", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
    workspaces: [ws("w1", "Acme", true)],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));

  expect(await screen.findByText("Bob Member")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Actions for Bob Member" }));
  expect(screen.getByRole("menuitem", { name: "Remove" })).toBeVisible();
  expect(screen.getByRole("menuitem", { name: "Make owner" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Invite member" })).toBeEnabled();
});

it("a non-owner can invite but has no owner actions and can leave", async () => {
  setup("/app/members", () => ({
    user: { id: "u2", name: "Bob Member", email: "bob@example.com", emailVerified: true },
    workspaces: [ws("w1", "Acme", false)],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));

  expect(await screen.findByText("Ada Owner")).toBeVisible();
  expect(screen.getByRole("button", { name: "Invite member" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Actions for Ada Owner" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Actions for Bob Member" }));
  expect(screen.getAllByRole("menuitem").map((i) => i.textContent)).toEqual(["Leave"]);
});

const unverified = (): Me => ({
  user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: false },
  workspaces: [ws("w1", "Acme", true)],
  currentWorkspaceId: "w1",
  platformAdmin: false,
  blockedOwned: [],
  twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
});

it("an account whose email isn't confirmed sees only the confirm screen, not the app", async () => {
  setup("/app/projects", unverified);

  expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeVisible();
  expect(screen.getByText("ada@example.com")).toBeVisible();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Projects" })).toBeNull();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeEnabled();
});

it("resends the verification link and shows a confirmation", async () => {
  const fetchMock = setup("/app/projects", unverified);

  await userEvent.click(await screen.findByRole("button", { name: "Send a new link" }));
  expect(await screen.findByText("A new link is on its way. It can take a minute to arrive.")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith("/api/auth/verify/resend", expect.objectContaining({ method: "POST" }));
  // Another link only after a minute: the button counts down.
  expect(screen.getByRole("button", { name: "Send a new link (1:00)" })).toBeDisabled();
});

it("says so when the email isn't confirmed yet after \"I've confirmed my email\"", async () => {
  setup("/app/projects", unverified);

  await userEvent.click(await screen.findByRole("button", { name: "I've confirmed my email" }));
  expect(
    await screen.findByText("We don't see the confirmation yet. Go to your inbox, click the link in the newest email from Vettora, then try again."),
  ).toBeVisible();
});

it("shows the server error when resending fails", async () => {
  setup("/app/projects", unverified, () => {}, () => json({ error: "Too many requests" }, 429));

  await userEvent.click(await screen.findByRole("button", { name: "Send a new link" }));
  expect(await screen.findByText("Too many requests")).toBeVisible();
});

it("sends a signed-out visitor to sign in and keeps the page they wanted", async () => {
  setup("/app/members?tab=1", () => json({ error: "Sign in required" }, 401));

  await vi.waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/signin/));
  expect(screen.getByTestId("location")).toHaveTextContent(
    `/signin?next=${encodeURIComponent("/app/members?tab=1")}`,
  );
});

it("switches to the first workspace when the current one is not the user's", async () => {
  let current = "gone"; // the server keeps answering with this id until the switch request arrives
  const fetchMock = setup(
    "/app/projects",
    () => ({
      user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
      workspaces: [ws("w1", "Acme", true), ws("w2", "Globex", false)],
      currentWorkspaceId: current,
      platformAdmin: false,
      blockedOwned: [],
      twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
    }),
    (id) => (current = id),
  );

  await vi.waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/workspaces/current",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ workspaceId: "w1" }) }),
    ),
  );
  expect(await screen.findByText("No projects yet")).toBeVisible();
});

it("the rail has a Candidates link to /app/candidates", async () => {
  setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
    workspaces: [ws("w1", "Acme", true)],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));
  const link = await screen.findByRole("link", { name: /Candidates/ });
  expect(link).toHaveAttribute("href", "/app/candidates");
});

it("the Platform link shows only for platform admins", async () => {
  const me = (platformAdmin: boolean) => (): Me => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
    workspaces: [ws("w1", "Acme", true)],
    currentWorkspaceId: "w1",
    platformAdmin,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  });
  setup("/app/projects", me(false));
  await screen.findByRole("link", { name: /Candidates/ });
  expect(screen.queryByRole("link", { name: /Platform/ })).toBeNull();
  cleanup();

  setup("/app/projects", me(true));
  const link = await screen.findByRole("link", { name: /Platform/ });
  expect(link).toHaveAttribute("href", "/app/platform");
});

it("a user with no organization left, e.g. a blocked one, is told to contact Vettora support", async () => {
  const onSwitch = vi.fn();
  setup(
    "/app/projects",
    () => ({
      user: { id: "u1", name: "Ada Owner", email: "ada@example.com", emailVerified: true },
      workspaces: [],
      currentWorkspaceId: null,
      platformAdmin: false,
      blockedOwned: [],
      twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
    }),
    onSwitch,
  );

  expect(
    await screen.findByText(
      "You don't have access to any organization. If your organization's access was blocked, contact Vettora support.",
    ),
  ).toBeVisible();
  expect(onSwitch).not.toHaveBeenCalled();
  expect(screen.queryByRole("heading", { name: /Delete candidate data/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete by email" })).toBeNull();
});

it("the owner of a blocked company can still delete everything about a candidate's email address", async () => {
  const fetchMock = setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [],
    currentWorkspaceId: null,
    platformAdmin: false,
    blockedOwned: [{ id: "w9", name: "Gone Co" }],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === "/api/workspaces/w9/erase-candidate" && init?.method === "POST" ? json({ ok: true }) : base(url, init),
  );

  expect(await screen.findByText(/You don't have access to any organization/)).toBeVisible();
  const section = screen.getByRole("region", { name: "Delete candidate data for Gone Co" });
  expect(
    within(section).getByText(
      "Your organization's access is blocked, but you can still delete everything about a candidate's email address.",
    ),
  ).toBeVisible();
  await userEvent.click(within(section).getByRole("button", { name: "Delete by email" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete everything about an email address" });
  await userEvent.type(within(dialog).getByLabelText("Email address"), "bea@example.test");
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete everything" }));

  expect(await within(section).findByText("Everything about bea@example.test is deleted.")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/workspaces/w9/erase-candidate",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "bea@example.test" }) }),
  );
  expect(screen.queryByRole("dialog", { name: "Delete everything about an email address" })).toBeNull();
});

it("an owner of a blocked company who also belongs to an active one sees the erase section in the normal shell", async () => {
  const fetchMock = setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [ws("w1", "Acme", false)],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [{ id: "w9", name: "Gone Co" }],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
    url === "/api/workspaces/w9/erase-candidate" && init?.method === "POST" ? json({ ok: true }) : base(url, init),
  );

  expect(await screen.findByText("No projects yet")).toBeVisible();
  expect(screen.queryByText(/You don't have access to any organization/)).toBeNull();
  const section = screen.getByRole("region", { name: "Delete candidate data for Gone Co" });
  await userEvent.click(within(section).getByRole("button", { name: "Delete by email" }));
  const dialog = await screen.findByRole("dialog", { name: "Delete everything about an email address" });
  await userEvent.type(within(dialog).getByLabelText("Email address"), "bea@example.test");
  await userEvent.click(within(dialog).getByRole("button", { name: "Delete everything" }));

  expect(await within(section).findByText("Everything about bea@example.test is deleted.")).toBeVisible();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/workspaces/w9/erase-candidate",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ email: "bea@example.test" }) }),
  );
});

it("applies the workspace brand colour; the rail always shows the Vettora mark", async () => {
  setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [{ ...ws("w1", "Acme", true), brandColor: "#d81b60", logoUrl: "/api/logos/w1/0123456789abcdef" }],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));

  // The mark links home (the dashboard).
  const home = await screen.findByRole("link", { name: "Home" });
  expect(home).toHaveAttribute("href", "/app");
  expect(home.querySelector("img")).toHaveAttribute("src", "/brand/vettora-icon.svg");
  expect(document.getElementById("brandcss")?.textContent).toContain(`--hero1:light-dark(${palette("#d81b60").hero1.join(",")})`);
  expect(screen.getByRole("link", { name: /Settings/ })).toHaveAttribute("href", "/app/settings");
  // With a logo, the header shows it in place of the company name.
  expect(screen.getByRole("img", { name: "Acme" })).toHaveAttribute("src", "/api/logos/w1/0123456789abcdef");
});

it("the owner sees the agreement banner until accepting", async () => {
  let accepted = false;
  const fetchMock = setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [{ ...ws("w1", "Acme", true), dpaAccepted: accepted }],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url === "/api/workspaces/dpa" && init?.method === "POST") {
      accepted = true;
      return json({ ok: true });
    }
    return base(url, init);
  });

  const text = "Acme hasn't accepted the data-processing agreement yet.";
  const banner = (await screen.findByText(text)).closest<HTMLElement>("[role=status]")!;
  expect(within(banner).getByRole("link", { name: "Read the agreement" })).toHaveAttribute("href", "/legal/dpa");
  await userEvent.click(within(banner).getByRole("button", { name: "Accept the agreement" }));
  await waitFor(() => expect(screen.queryByText(text)).toBeNull());
  expect(fetchMock).toHaveBeenCalledWith("/api/workspaces/dpa", expect.objectContaining({ method: "POST" }));
});

it("a member who isn't the owner doesn't see the agreement banner", async () => {
  setup("/app/members", () => ({
    user: { id: "u2", name: "Bob Member", email: "bob@example.test", emailVerified: true },
    workspaces: [{ ...ws("w1", "Acme", false), dpaAccepted: false }],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));
  expect(await screen.findByText("Ada Owner")).toBeVisible();
  expect(screen.queryByText(/data-processing agreement/)).toBeNull();
});

const two = () => ({
  user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
  workspaces: [ws("w1", "Acme", true), ws("w2", "Globex", false)],
  currentWorkspaceId: "w1",
  platformAdmin: false,
  blockedOwned: [],
  twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
});

it("the profile menu shows name, email and Sign out", async () => {
  setup("/app/projects", two);
  await userEvent.click(await screen.findByRole("button", { name: "Account: Ada Owner" }));
  const menu = screen.getByRole("menu");
  expect(menu).toHaveAccessibleName("Account: Ada Owner");
  expect(within(menu).getByText("Ada Owner")).toBeVisible();
  expect(within(menu).getByText("ada@example.test")).toBeVisible();
  expect(within(menu).getByRole("menuitem", { name: "Sign out" })).toBeVisible();
});

it("Sign out from the profile menu signs out", async () => {
  const fetchMock = setup("/app/projects", two);
  await userEvent.click(await screen.findByRole("button", { name: /^Account/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/signout", expect.objectContaining({ method: "POST" })));
  await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent("/signin"));
});

it("organizations are listed in the profile menu and switching works", async () => {
  const switched: string[] = [];
  setup("/app/projects", two, (id) => switched.push(id));
  await userEvent.click(await screen.findByRole("button", { name: /^Account/ }));
  expect(screen.getByText("Switch organization")).toBeVisible();
  expect(screen.getByRole("menuitemradio", { name: "Acme" })).toHaveAttribute("aria-checked", "true");
  expect(screen.getByRole("menuitemradio", { name: "Globex" })).toHaveAttribute("aria-checked", "false");
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Globex" }));
  await waitFor(() => expect(switched).toEqual(["w2"]));
});

it("choosing the current organization does not switch", async () => {
  const switched: string[] = [];
  setup("/app/projects", two, (id) => switched.push(id));
  await userEvent.click(await screen.findByRole("button", { name: /^Account/ }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Acme" }));
  expect(screen.queryByRole("menu")).toBeNull();
  await new Promise((r) => setTimeout(r, 50));
  expect(switched).toEqual([]);
});

it("a single organization shows no switcher in the profile menu", async () => {
  setup("/app/projects", () => ({ ...two(), workspaces: [ws("w1", "Acme", true)] }));
  await userEvent.click(await screen.findByRole("button", { name: /^Account/ }));
  expect(screen.queryByText("Switch organization")).toBeNull();
  // One rule, between Two-step verification and Sign out (the heading draws its own).
  expect(screen.getAllByRole("separator")).toHaveLength(1);
  expect(screen.getByRole("menuitem", { name: "Two-step verification (2FA): On" })).toBeVisible();
});

it("there is no separate Sign out link or Workspace select", async () => {
  setup("/app/projects", two);
  await screen.findByRole("button", { name: /^Account/ });
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("the company-logo slot never shows the Vettora image", async () => {
  setup("/app/projects", () => ({
    user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
    workspaces: [ws("w1", "Acme", true)],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  }));

  const rail = await screen.findByRole("navigation", { name: "Main" });
  // Without a logo the top bar shows the company name as text.
  expect(screen.getByText("Acme")).toBeVisible();
  const marks = [...document.querySelectorAll('img[src="/brand/vettora-icon.svg"]')];
  expect(marks.length).toBeGreaterThan(0);
  for (const m of marks) expect(rail.contains(m)).toBe(true);
});
