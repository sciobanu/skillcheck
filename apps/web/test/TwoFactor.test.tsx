import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import { ApiError, request, TWO_FACTOR_EVENT, type Me, type TwoFactor } from "../src/api";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const tf = (over: Partial<TwoFactor> = {}): TwoFactor => ({ state: "ok", on: false, since: null, backupCodesLeft: 0, requiredBy: [], ...over });
const meWith = (twoFactor: TwoFactor, role: "owner" | "member" = "owner"): Me => ({
  user: { id: "u1", name: "Maya Lind", email: "maya@northwind.example", emailVerified: true },
  workspaces: [{ id: "w1", name: "Northwind Hiring", role, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true }],
  currentWorkspaceId: "w1",
  platformAdmin: false,
  blockedOwned: [],
  twoFactor,
});
const CODES = ["4fk2-9wqd", "h7mc-2zrt", "pq8e-x3ka", "v6tn-8bym", "c2rw-5hje", "z9ds-q4lf", "m3xa-7ugk", "t8bh-6pwn", "e5jq-1rvc", "w4ly-9nkd"];

type Routes = Record<string, (init?: RequestInit) => Response>;
function setup(path: string, me: () => Me, routes: Routes = {}) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/me") return json(me());
    const key = `${init?.method ?? "GET"} ${url}`;
    if (routes[key]) return routes[key](init);
    if (url === "/api/projects" || url === "/api/templates" || url === "/api/members/invitations") return json([]);
    return json({ error: "unexpected " + key }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}
const bodyOf = (fetchMock: ReturnType<typeof setup>, key: string) => {
  const call = fetchMock.mock.calls.find(([url, init]) => `${init?.method ?? "GET"} ${url}` === key);
  return call ? JSON.parse(String(call[1]!.body)) : undefined;
};

it("without 2FA the reminder shows; the profile menu sets it up: scan, confirm, backup codes", async () => {
  let current = tf();
  const fetchMock = setup("/app/projects", () => meWith(current), {
    "POST /api/me/2fa/setup": () => json({ secret: "JBSWY3DPEHPK3PXP4K7QMZ2N", uri: "otpauth://totp/Vettora:maya?secret=JBSWY3DPEHPK3PXP4K7QMZ2N&issuer=Vettora" }),
    "POST /api/me/2fa/enable": () => {
      current = tf({ on: true, since: "2026-12-11T12:00:00Z", backupCodesLeft: 10 });
      return json({ backupCodes: CODES });
    },
  });
  expect(await screen.findByText("Please activate 2FA from your profile menu.")).toBeVisible();
  expect(screen.getByTitle("2FA is off")).toBeInTheDocument();

  await userEvent.click(screen.getByRole("button", { name: /^Account/ }));
  await userEvent.click(screen.getByRole("menuitem", { name: /Two-step verification/ }));
  const dialog = await screen.findByRole("dialog", { name: "Set up two-step verification" });
  expect(await within(dialog).findByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  expect(within(dialog).getByTestId("secret-key")).toHaveTextContent("JBSW Y3DP EHPK 3PXP 4K7Q MZ2N");
  const steps = within(dialog).getByRole("list", { name: "Steps" });
  const items = within(steps).getAllByRole("listitem");
  expect(items.map((li) => li.textContent)).toEqual([expect.stringContaining("Scan"), expect.stringContaining("Confirm"), expect.stringContaining("Backup codes")]);
  expect(items.filter((li) => li.getAttribute("aria-current") === "step")).toEqual([items[0]]);
  expect(within(steps).queryAllByRole("button")).toHaveLength(0);

  await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));
  await userEvent.type(within(dialog).getByLabelText("Code"), "482913");
  await userEvent.click(within(dialog).getByRole("button", { name: "Turn on 2FA" }));
  expect(bodyOf(fetchMock, "POST /api/me/2fa/enable")).toEqual({ code: "482913" });

  const list = await within(dialog).findByRole("list", { name: "Backup codes" });
  expect(within(list).getAllByRole("listitem").map((li) => li.textContent)).toEqual(CODES);
  const done = within(dialog).getByRole("button", { name: "Done" });
  expect(done).toBeDisabled();
  await userEvent.click(within(dialog).getByRole("checkbox", { name: "I saved my backup codes" }));
  await userEvent.click(done);
  await waitFor(() => expect(screen.queryByText("Please activate 2FA from your profile menu.")).toBeNull());
});

it("after the password, only the code step shows; the code finishes signing in", async () => {
  let current = tf({ state: "code", on: true });
  const fetchMock = setup("/app/projects", () => ({ ...meWith(current), workspaces: current.state === "code" ? [] : meWith(current).workspaces }), {
    "POST /api/auth/2fa/verify": () => {
      current = tf({ on: true, backupCodesLeft: 10 });
      return json({ ok: true });
    },
  });
  expect(await screen.findByRole("heading", { name: "Enter your code" })).toBeVisible();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();

  await userEvent.click(screen.getByRole("button", { name: "Use a backup code" }));
  expect(screen.getByRole("heading", { name: "Use a backup code" })).toBeVisible();
  expect(screen.getByText(/Lost your phone and your backup codes\?/)).toBeVisible();
  await userEvent.type(screen.getByLabelText("Backup code"), "h7mc-2zrt");
  await userEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(bodyOf(fetchMock, "POST /api/auth/2fa/verify")).toEqual({ code: "h7mc-2zrt" });
  expect(await screen.findByRole("navigation", { name: "Main" })).toBeVisible();
});

it("when an organization requires 2FA, the setup replaces the whole app; Sign out is the only other way", async () => {
  setup("/app/projects", () => meWith(tf({ state: "setup", requiredBy: ["Northwind Hiring"] }), "member"), {
    "POST /api/me/2fa/setup": () => json({ secret: "JBSWY3DPEHPK3PXP4K7QMZ2N", uri: "otpauth://totp/Vettora:maya?secret=JBSWY3DPEHPK3PXP4K7QMZ2N" }),
  });
  expect(await screen.findByRole("heading", { name: "Set up 2FA to continue" })).toBeVisible();
  expect(screen.getByText("Northwind Hiring requires two-step verification.")).toBeVisible();
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Account/ })).toBeNull();
  expect(screen.getByRole("button", { name: "Sign out" })).toBeVisible();
  expect(await screen.findByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
});

it("a refused change reports the 2FA state and that it wasn't saved", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Your organization requires two-step verification (2FA).", twoFactor: "setup" }, 403)));
  const events: unknown[] = [];
  const listen = (e: Event) => events.push((e as CustomEvent).detail);
  window.addEventListener(TWO_FACTOR_EVENT, listen);
  const err = await request("POST", "/api/projects", { name: "X" }).catch((e: unknown) => e);
  await request("GET", "/api/projects").catch(() => {});
  window.removeEventListener(TWO_FACTOR_EVENT, listen);
  expect(err).toBeInstanceOf(ApiError);
  expect((err as ApiError).twoFactor).toBe("setup");
  expect(events).toEqual([{ state: "setup", lost: true }, { state: "setup", lost: false }]);
});

it("Settings › Security: an owner with 2FA requires it with a code", async () => {
  const policy = {
    required: false,
    since: null,
    byName: null,
    people: [
      { userId: "u1", name: "Maya Lind", role: "owner", on: true },
      { userId: "u2", name: "Lisa Park", role: "member", on: false },
    ],
  };
  const fetchMock = setup("/app/settings", () => meWith(tf({ on: true, backupCodesLeft: 10 })), {
    "GET /api/settings": () =>
      json({ name: "Northwind Hiring", brandColor: "#0b57d0", logoUrl: null, privacyNotice: "", defaultPrivacyNotice: "", retentionMonths: 6, isOwner: true, role: "owner", notifySubmissions: true }),
    "GET /api/settings/two-factor": () => json(policy),
    "PUT /api/settings/two-factor": () => json({ ...policy, required: true, since: "2026-12-11T12:00:00Z", byName: "Maya Lind" }),
  });
  // The card is closed; its summary says how things stand.
  const security = await screen.findByRole("button", { name: "Security" });
  expect(screen.getByText("Two-step verification not required · 1 of 2 people have it on")).toBeVisible();
  expect(await screen.findByText("1 of 2 people have 2FA on")).not.toBeVisible();
  await userEvent.click(security);
  await waitFor(() => expect(screen.getByText("1 of 2 people have 2FA on")).toBeVisible());
  await userEvent.click(screen.getByRole("switch", { name: "Require two-step verification" }));
  const dialog = await screen.findByRole("dialog", { name: "Require 2FA in Northwind Hiring?" });
  expect(within(dialog).getByText("Lisa Park")).toBeVisible();
  await userEvent.type(within(dialog).getByLabelText("Your code, to confirm"), "317604");
  await userEvent.click(within(dialog).getByRole("button", { name: "Require 2FA" }));
  expect(bodyOf(fetchMock, "PUT /api/settings/two-factor")).toEqual({ required: true, code: "317604" });
  expect(await screen.findByText(/Required since/)).toBeVisible();
  expect(screen.getByText("Blocked until they set it up")).toBeVisible();
});

it("Settings › Security: an admin without 2FA is asked to turn on their own first", async () => {
  setup("/app/settings", () => meWith(tf({ on: false })), {
    "GET /api/settings": () =>
      json({ name: "Northwind Hiring", brandColor: "#0b57d0", logoUrl: null, privacyNotice: "", defaultPrivacyNotice: "", retentionMonths: 6, isOwner: true, role: "owner", notifySubmissions: true }),
    "GET /api/settings/two-factor": () => json({ required: false, since: null, byName: null, people: [{ userId: "u1", name: "Maya Lind", role: "owner", on: false }] }),
  });
  await userEvent.click(await screen.findByRole("button", { name: "Security" }));
  await userEvent.click(await screen.findByRole("switch", { name: "Require two-step verification" }));
  expect(await screen.findByRole("dialog", { name: "Turn on your own 2FA first" })).toBeVisible();
});

it("Members shows a 2FA column when the server sends it (owners and admins)", async () => {
  setup("/app/members", () => meWith(tf({ on: true })), {
    "GET /api/members": () =>
      json([
        { userId: "u1", name: "Maya Lind", email: "maya@northwind.example", role: "owner", joinedAt: "2026-11-03T09:00:00Z", emailConfirmed: true, twoFactor: true },
        { userId: "u2", name: "Lisa Park", email: "lisa@northwind.example", role: "member", joinedAt: "2026-12-02T09:00:00Z", emailConfirmed: true, twoFactor: false },
      ]),
  });
  expect(await screen.findByRole("columnheader", { name: "2FA" })).toBeVisible();
  const lisa = screen.getByText("Lisa Park").closest("tr")!;
  expect(within(lisa).getByText("Off")).toBeVisible();
});

it("the reminder is a status; Not now hides it for the session", async () => {
  sessionStorage.clear();
  setup("/app/projects", () => meWith(tf()));
  const banner = (await screen.findByText("Please activate 2FA from your profile menu.")).closest<HTMLElement>("[role=status]")!;
  expect(within(banner).getByText("Please activate 2FA from your profile menu.")).toBeVisible();
  expect(within(banner).getByRole("button", { name: "Activate 2FA" })).toBeVisible();
  await userEvent.click(within(banner).getByRole("button", { name: "Not now" }));
  expect(screen.queryByText("Please activate 2FA from your profile menu.")).toBeNull();
  expect(sessionStorage.getItem("vettora.2fa-banner-dismissed")).toBe("1");
  sessionStorage.clear();
});

it("a refused change shows an alert on the setup page; the requirement itself is not an alert", async () => {
  setup("/app/projects", () => meWith(tf({ state: "setup", requiredBy: ["Northwind Hiring"] }), "member"), {
    "POST /api/me/2fa/setup": () => json({ secret: "JBSWY3DPEHPK3PXP4K7QMZ2N", uri: "otpauth://totp/Vettora:maya?secret=JBSWY3DPEHPK3PXP4K7QMZ2N" }),
  });
  await screen.findByRole("heading", { name: "Set up 2FA to continue" });
  act(() => {
    window.dispatchEvent(new CustomEvent(TWO_FACTOR_EVENT, { detail: { state: "setup", lost: true } }));
  });
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("Northwind Hiring now requires 2FA. Your last change wasn't saved.");
  expect(screen.queryAllByRole("alert")).toHaveLength(1);
});
