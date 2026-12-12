import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { App } from "../src/App";
import type { Me, Role, WorkspaceSettings } from "../src/api";
import { palette } from "../src/theme/palette";

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const LOGO = "/api/logos/w1/0123456789abcdef";

const settings = (over: Partial<WorkspaceSettings> = {}): WorkspaceSettings => ({
  name: "Acme",
  brandColor: "#0b57d0",
  logoUrl: null,
  privacyNotice: "",
  defaultPrivacyNotice: "Your answers are shared only with the hiring team.",
  retentionMonths: 6,
  role: "owner",
  notifySubmissions: true,
  ...over,
});

const me = (role: Role): Me => ({
  user: { id: "u1", name: "Ada Owner", email: "ada@example.test", emailVerified: true },
  workspaces: [{ id: "w1", name: "Acme", role, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true }],
  currentWorkspaceId: "w1",
  platformAdmin: false,
  blockedOwned: [],
  twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
});

function setup(initial: WorkspaceSettings) {
  let current = initial;
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (url === "/api/me") return json(me(current.role));
      if (url === "/api/settings" && method === "GET") return json(current);
      if (url === "/api/settings" && method === "PATCH") return json((current = { ...current, ...body }));
      if (url === "/api/settings/logo" && method === "PUT") return json((current = { ...current, logoUrl: LOGO }));
      if (url === "/api/settings/logo" && method === "DELETE") return json((current = { ...current, logoUrl: null }));
      if (url === "/api/workspaces/current" && method === "DELETE") return new Response(null, { status: 204 });
      if (url === "/api/settings/notifications" && method === "PUT") {
        current = { ...current, notifySubmissions: body.submissions };
        return json({ submissions: body.submissions });
      }
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/settings"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const writes = (calls: { method: string }[]) => calls.filter((c) => c.method !== "GET");

it("the owner saves name, colour, notice and retention", async () => {
  const calls = setup(settings());
  const name = await screen.findByLabelText("Organization name");
  expect(name).toHaveValue("Acme");
  expect(screen.getByText("Your brand on the candidate pages, the invitation emails and the PDF reports.")).toBeVisible();
  expect(screen.getByLabelText("Notice text")).toHaveAttribute(
    "placeholder",
    "Your answers are shared only with the hiring team.",
  );

  await userEvent.clear(name);
  await userEvent.type(name, "Acme Hiring");
  await userEvent.click(screen.getByRole("button", { name: "Colour #00897b" }));
  await userEvent.type(screen.getByLabelText("Notice text"), "We keep your answers for a year.");
  const retention = screen.getByRole("combobox", { name: "Keep candidate data for" });
  await userEvent.click(retention);
  expect(await screen.findByRole("option", { name: "1 month after their last activity" })).toBeInTheDocument();
  expect(screen.getAllByRole("option")).toHaveLength(24);
  await userEvent.click(screen.getByRole("option", { name: "12 months after their last activity" }));
  await userEvent.click(screen.getByRole("button", { name: "Save settings" }));

  expect(await screen.findByText("Settings saved.")).toBeVisible();
  expect(writes(calls)).toEqual([
    {
      method: "PATCH",
      url: "/api/settings",
      body: {
        name: "Acme Hiring",
        brandColor: "#00897b",
        privacyNotice: "We keep your answers for a year.",
        retentionMonths: 12,
      },
    },
  ]);
  expect(screen.getByLabelText("Organization name")).toHaveValue("Acme Hiring");
});

it("a typed custom colour becomes the brand only once it is a full colour", async () => {
  const calls = setup(settings());
  const preview = await screen.findByRole("group", { name: "Preview" });
  const custom = screen.getByLabelText("Custom colour");
  await userEvent.clear(custom);
  await userEvent.type(custom, "#12");
  expect(preview.style.getPropertyValue("--hero1")).toBe(`light-dark(${palette("#0b57d0").hero1.join(",")})`);

  await userEvent.type(custom, "3456");
  expect(preview.style.getPropertyValue("--hero1")).toBe(`light-dark(${palette("#123456").hero1.join(",")})`);
  expect(screen.getByRole("button", { name: "Colour #0b57d0" })).toHaveAttribute("aria-pressed", "false");

  await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() => expect(calls.find((c) => c.method === "PATCH")?.body).toMatchObject({ brandColor: "#123456" }));
});

it("discard puts the saved values back", async () => {
  const calls = setup(settings());
  const name = await screen.findByLabelText("Organization name");
  await userEvent.type(name, " Ltd");
  await userEvent.click(screen.getByRole("button", { name: "Discard changes" }));
  expect(name).toHaveValue("Acme");
  expect(writes(calls)).toEqual([]);
});

it("picking a swatch updates the preview", async () => {
  setup(settings());
  const preview = await screen.findByRole("group", { name: "Preview" });
  expect(preview.style.getPropertyValue("--hero1")).toBe(`light-dark(${palette("#0b57d0").hero1.join(",")})`);
  expect(screen.getByRole("button", { name: "Colour #0b57d0" })).toHaveAttribute("aria-pressed", "true");

  await userEvent.click(screen.getByRole("button", { name: "Colour #d81b60" }));

  expect(preview.style.getPropertyValue("--hero1")).toBe(`light-dark(${palette("#d81b60").hero1.join(",")})`);
  expect(screen.getByRole("button", { name: "Colour #d81b60" })).toHaveAttribute("aria-pressed", "true");
  expect(screen.getByRole("button", { name: "Colour #0b57d0" })).toHaveAttribute("aria-pressed", "false");
  expect(screen.getByLabelText("Custom colour")).toHaveValue("#d81b60");
});

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];

it("uploading a logo sends it and shows it", async () => {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 400, height: 100, close: () => {} })));
  const calls = setup(settings());
  await screen.findByLabelText("Organization name");
  expect(screen.getByText("No logo")).toBeVisible();

  await userEvent.upload(screen.getByLabelText("Logo file"), new File([new Uint8Array(PNG)], "logo.png", { type: "image/png" }));

  expect(await screen.findByRole("img", { name: "Logo preview" })).toHaveAttribute("src", LOGO);
  expect(writes(calls)).toEqual([
    {
      method: "PUT",
      url: "/api/settings/logo",
      body: { dataUrl: `data:image/png;base64,${btoa(String.fromCharCode(...PNG))}`, width: 400, height: 100 },
    },
  ]);
  expect(screen.getByRole("button", { name: "Replace logo" })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(await screen.findByText("No logo")).toBeVisible();
  expect(writes(calls).at(-1)).toMatchObject({ method: "DELETE", url: "/api/settings/logo" });
});

it("a non-image or too large logo is refused before upload", async () => {
  vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 400, height: 100, close: () => {} })));
  const user = userEvent.setup({ applyAccept: false });
  const calls = setup(settings());
  await screen.findByLabelText("Organization name");

  await user.upload(screen.getByLabelText("Logo file"), new File(["hello"], "notes.txt", { type: "text/plain" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a PNG, JPEG or WebP image.");

  const big = new File([new Uint8Array(200 * 1024 + 1)], "big.png", { type: "image/png" });
  await user.upload(screen.getByLabelText("Logo file"), big);
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The logo can be at most 200 KB."));
  expect(writes(calls)).toEqual([]);
});

it("a member sees read-only settings", async () => {
  setup(settings({ role: "member", logoUrl: LOGO, privacyNotice: "Our own notice." }));
  expect(await screen.findByText("Only admins can change these settings.")).toBeVisible();
  expect(screen.getByLabelText("Organization name")).toHaveValue("Acme");
  expect(screen.getByLabelText("Organization name")).toBeDisabled();
  expect(screen.getByLabelText("Notice text")).toHaveValue("Our own notice.");
  expect(screen.getByLabelText("Notice text")).toBeDisabled();
  expect(screen.getByRole("combobox", { name: "Keep candidate data for" })).toBeDisabled();
  expect(screen.getByLabelText("Custom colour")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Colour #0b57d0" })).toBeDisabled();
  expect(screen.getByRole("img", { name: "Logo preview" })).toHaveAttribute("src", LOGO);
  expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Discard changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: /logo/ })).toBeNull();
  expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
});

it("says older candidate data is deleted every hour", async () => {
  setup(settings());
  expect(await screen.findByText("Older candidate data is deleted automatically every hour.")).toBeVisible();
});

it("the notification switch saves", async () => {
  const calls = setup(settings({ role: "member" }));
  const box = await screen.findByRole("switch", { name: "Email me when a candidate submits" });
  expect(screen.getByRole("heading", { name: "Your notifications" })).toBeVisible();
  expect(box).toBeChecked();
  expect(box).toBeEnabled();

  await userEvent.click(box);
  await waitFor(() => expect(box).not.toBeChecked());
  expect(writes(calls)).toEqual([{ method: "PUT", url: "/api/settings/notifications", body: { submissions: false } }]);

  await userEvent.click(box);
  await waitFor(() => expect(box).toBeChecked());
  expect(writes(calls).at(-1)).toEqual({ method: "PUT", url: "/api/settings/notifications", body: { submissions: true } });
});

it("deleting the workspace needs its name and the owner's password", async () => {
  const calls = setup(settings());
  // The danger area is closed until opened.
  const heading = await screen.findByRole("heading", { name: "Danger area" });
  const toggle = within(heading).getByRole("button");
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(toggle).toHaveAccessibleDescription("Delete the organization");
  await userEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const section = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  await waitFor(() => expect(section).toBeVisible());
  expect(
    within(section).getByText("Deletes all projects, candidates, results and members of Acme. This can't be undone."),
  ).toBeVisible();
  const confirm = within(section).getByLabelText("Type Acme to confirm");
  const button = within(section).getByRole("button", { name: "Delete organization" });
  expect(button).toBeDisabled();
  await userEvent.type(confirm, "acme");
  expect(button).toBeDisabled();
  await userEvent.clear(confirm);
  await userEvent.type(confirm, "Acme");
  expect(button).toBeDisabled();
  await userEvent.type(within(section).getByLabelText("Your password"), "correct horse battery");
  expect(button).toBeEnabled();
  expect(writes(calls)).toEqual([]);

  await userEvent.click(button);
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull());
  expect(writes(calls)).toEqual([
    { method: "DELETE", url: "/api/workspaces/current", body: { confirmName: "Acme", password: "correct horse battery" } },
  ]);
});

it("an admin edits the settings but has no delete section", async () => {
  const calls = setup(settings({ role: "admin" }));
  const name = await screen.findByLabelText("Organization name");
  expect(screen.queryByText("Only admins can change these settings.")).toBeNull();
  expect(name).toBeEnabled();
  await userEvent.clear(name);
  await userEvent.type(name, "Acme Two");
  await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() => expect(writes(calls)).toEqual([expect.objectContaining({ method: "PATCH", url: "/api/settings" })]));
  expect(screen.queryByRole("heading", { name: "Delete organization" })).toBeNull();
});

it("a member has no delete section", async () => {
  setup(settings({ role: "member" }));
  await screen.findByLabelText("Organization name");
  expect(screen.queryByRole("heading", { name: "Delete organization" })).toBeNull();
});

it("every input has a label", async () => {
  setup(settings());
  const form = (await screen.findByLabelText("Organization name")).closest("form")!;
  const controls = form.querySelectorAll(":is(input:not([type=hidden], [type=file]), select, textarea, button):not([hidden])");
  expect(controls.length).toBeGreaterThan(10);
  for (const c of controls) expect(c).toHaveAccessibleName();
});

it("unsaved changes are dropped when the workspace changes", async () => {
  let currentId = "w1";
  const byId: Record<string, WorkspaceSettings> = { w1: settings(), w2: settings({ name: "Globex" }) };
  const calls: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (url === "/api/me")
        return json({
          ...me("owner"),
          workspaces: [
            { id: "w1", name: "Acme", role: "owner", privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true },
            { id: "w2", name: "Globex", role: "owner", privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true },
          ],
          currentWorkspaceId: currentId,
          blockedOwned: [],
          twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
        });
      if (url === "/api/workspaces/current" && method === "POST") {
        currentId = body.workspaceId;
        return json({ ok: true });
      }
      if (url === "/api/settings" && method === "GET") return json(byId[currentId]);
      if (url === "/api/settings" && method === "PATCH") return json((byId[currentId] = { ...byId[currentId]!, ...body }));
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={["/app/settings"]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );

  const name = await screen.findByLabelText("Organization name");
  await userEvent.type(name, " Ltd");
  await userEvent.click(screen.getByRole("button", { name: "Colour #d81b60" }));
  await userEvent.click(screen.getByRole("button", { name: /^Account/ }));
  await userEvent.click(screen.getByRole("menuitemradio", { name: "Globex" }));

  await waitFor(() => expect(screen.getByLabelText("Organization name")).toHaveValue("Globex"));
  expect(screen.getByRole("button", { name: "Colour #0b57d0" })).toHaveAttribute("aria-pressed", "true");
  await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
  expect(calls.find((c) => c.method === "PATCH")?.body).toEqual({
    name: "Globex",
    brandColor: "#0b57d0",
    privacyNotice: "",
    retentionMonths: 6,
  });
});
