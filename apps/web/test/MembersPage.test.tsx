import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { renderWithTheme } from "./render";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { Me, Member, MemberInvitation } from "../src/api";
import { Members } from "../src/pages/Members";
import { useMe } from "../src/shell/useMe";

/** Members reads the signed-in user, which the app shell loads first. */
function Loaded() {
  return useMe().data ? <Members /> : null;
}

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const MEMBERS: Member[] = [
  { userId: "u1", name: "Ada Owner", email: "ada@example.com", role: "owner", joinedAt: "2026-11-03T12:00:00Z", emailConfirmed: true },
  { userId: "u2", name: "Bob Admin", email: "bob@example.com", role: "admin", joinedAt: "2026-11-18T12:00:00Z", emailConfirmed: true },
  { userId: "u3", name: "Cy Member", email: "cy@example.com", role: "member", joinedAt: "2026-12-02T12:00:00Z", emailConfirmed: true },
];
const UNCONFIRMED: Member = { userId: "u4", name: "Di Late", email: "di@example.com", role: "member", joinedAt: "2026-12-10T12:00:00Z", emailConfirmed: false };

/** Signs in as the member with `userId`; their role in the organization comes from MEMBERS. */
function setup(userId: string, invitations: MemberInvitation[] = [], members: Member[] = MEMBERS) {
  const mine = MEMBERS.find((m) => m.userId === userId)!;
  const me: Me = {
    user: { id: userId, name: mine.name, email: mine.email, emailVerified: true },
    workspaces: [
      { id: "w1", name: "Acme", role: mine.role, privacyNotice: "", brandColor: "#0b57d0", logoUrl: null, dpaAccepted: true },
    ],
    currentWorkspaceId: "w1",
    platformAdmin: false,
    blockedOwned: [],
    twoFactor: { state: "ok" as const, on: true, since: null, backupCodesLeft: 10, requiredBy: [] },
  };
  const writes: { method: string; url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") writes.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url === "/api/me") return json(me);
      if (url === "/api/members" && method === "GET") return json(members);
      if (url === "/api/members/invitations" && method === "GET") return json(invitations);
      if (method !== "GET") return new Response(null, { status: 204 });
      return json({ error: "unexpected " + url }, 500);
    }),
  );
  renderWithTheme(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <Loaded />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return writes;
}

const row = (name: string) => screen.getByRole("row", { name: new RegExp(name) });
const menuOf = (name: string) => within(row(name)).queryByRole("button", { name: `Actions for ${name}` });
const itemsOf = async (name: string) => {
  await userEvent.click(menuOf(name)!);
  return screen.getAllByRole("menuitem").map((i) => i.textContent);
};

it("lists members with a role pill, joined date and (you)", async () => {
  setup("u1");
  expect(await screen.findByRole("heading", { name: /Members\s*· 3/ })).toBeVisible();
  expect(screen.getByText("People who can manage projects and candidates in Acme.")).toBeVisible();
  expect(within(row("Ada Owner")).getByText("(you)")).toBeVisible();
  expect(within(row("Ada Owner")).getByText("Owner")).toBeVisible();
  expect(within(row("Ada Owner")).getByText("3 Nov 2026")).toBeVisible();
  expect(within(row("Bob Admin")).getByText("Admin")).toBeVisible();
  expect(within(row("Cy Member")).getByText("Member")).toBeVisible();
});

it("the owner has no menu on their own row and a full menu on the others", async () => {
  setup("u1");
  await screen.findByText("Bob Admin");
  expect(menuOf("Ada Owner")).toBeNull();
  expect(await itemsOf("Bob Admin")).toEqual(["Make member", "Make owner", "Remove"]);
});

it("an admin can make a member an admin and remove them, but not hand over ownership", async () => {
  const writes = setup("u2");
  await screen.findByText("Cy Member");
  expect(menuOf("Ada Owner")).toBeNull();
  expect(await itemsOf("Cy Member")).toEqual(["Make admin", "Remove"]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Make admin" }));
  await waitFor(() => expect(writes).toEqual([{ method: "PATCH", url: "/api/members/u3", body: { role: "admin" } }]));
  expect(await screen.findByText("Cy Member is now an admin.")).toBeVisible();
});

it("an owner or admin can send the invitation again to a member who hasn't confirmed their email", async () => {
  const writes = setup("u2", [], [...MEMBERS, UNCONFIRMED]);
  await screen.findByText("Di Late");
  const row = screen.getByText("Di Late").closest("tr")!;
  expect(within(row).getByText("Email not confirmed")).toBeVisible();
  expect(within(screen.getByText("Cy Member").closest("tr")!).queryByText("Email not confirmed")).toBeNull();
  expect(await itemsOf("Di Late")).toEqual(["Resend invitation", "Make admin", "Remove"]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Resend invitation" }));
  await waitFor(() => expect(writes).toEqual([{ method: "POST", url: "/api/members/u4/resend-invitation", body: undefined }]));
  expect(await screen.findByText("Invitation sent again to di@example.com.")).toBeVisible();
});

it("a member gets no Resend invitation for others", async () => {
  setup("u3", [], [...MEMBERS, UNCONFIRMED]);
  await screen.findByText("Di Late");
  expect(menuOf("Di Late")).toBeNull();
});

it("a member only gets Leave on their own row", async () => {
  const writes = setup("u3");
  await screen.findByText("Bob Admin");
  expect(menuOf("Ada Owner")).toBeNull();
  expect(menuOf("Bob Admin")).toBeNull();
  expect(await itemsOf("Cy Member")).toEqual(["Leave"]);
  await userEvent.click(screen.getByRole("menuitem", { name: "Leave" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Leave" }));
  await waitFor(() => expect(writes).toEqual([{ method: "DELETE", url: "/api/members/u3", body: undefined }]));
});

it("Make owner and Remove ask first; Make owner needs the password", async () => {
  const writes = setup("u1");
  await screen.findByText("Bob Admin");
  await itemsOf("Bob Admin");
  await userEvent.click(screen.getByRole("menuitem", { name: "Make owner" }));
  expect(screen.getByText("Make Bob Admin the owner? You will become an admin.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(writes).toEqual([]);

  await itemsOf("Bob Admin");
  await userEvent.click(screen.getByRole("menuitem", { name: "Make owner" }));
  const dialog = screen.getByRole("dialog");
  expect(within(dialog).getByRole("button", { name: "Make owner" })).toBeDisabled();
  await userEvent.type(within(dialog).getByLabelText("Your password"), "correct horse battery");
  await userEvent.click(within(dialog).getByRole("button", { name: "Make owner" }));
  await waitFor(() =>
    expect(writes).toEqual([{ method: "POST", url: "/api/workspaces/owner", body: { userId: "u2", password: "correct horse battery" } }]),
  );
  writes.length = 0;
  await userEvent.click(menuOf("Cy Member")!);
  await userEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
  await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(writes).toEqual([{ method: "DELETE", url: "/api/members/u3", body: undefined }]));
});

const day = 24 * 60 * 60 * 1000;
const invitation = (over: Partial<MemberInvitation>): MemberInvitation => ({
  id: "i1",
  email: "new@example.com",
  role: "member",
  invitedBy: { id: "u1", name: "Ada Owner" },
  sentAt: new Date(Date.now() - day).toISOString(),
  expiresAt: new Date(Date.now() + 6 * day).toISOString(),
  state: "pending",
  ...over,
});

it("lists invitations with sender, expiry and actions, and hides the section when there are none", async () => {
  setup("u1", [invitation({})]);
  const r = await screen.findByRole("row", { name: /new@example.com/ });
  expect(screen.getByRole("heading", { name: /Invitations\s*· 1/ })).toBeVisible();
  expect(within(r).getByText("by Ada Owner")).toBeVisible();
  expect(within(r).getByText(/in [56] days/)).toBeVisible();
  expect(within(r).getByRole("button", { name: /Copy invitation link/ })).toBeVisible();
});

it("shows no Invitations section without invitations", async () => {
  setup("u1");
  await screen.findByText("Bob Admin");
  expect(screen.queryByRole("heading", { name: /Invitations/ })).toBeNull();
});

it("renders a never-sent invitation the server reports as expired, without Copy link", async () => {
  setup("u1", [invitation({ state: "expired", sentAt: null, expiresAt: new Date(Date.now() - 2 * day).toISOString() })]);
  const r = await screen.findByRole("row", { name: /new@example.com/ });
  expect(within(r).getByText(/Expired \d{1,2} [A-Z][a-z]{2}/)).toBeVisible();
  expect(within(r).getByRole("button", { name: "Resend" })).toBeVisible();
  expect(within(r).queryByRole("button", { name: /Copy invitation link/ })).toBeNull();
});

it("a member acts only on member-role invitations they sent", async () => {
  setup("u3", [
    invitation({ id: "i1", email: "mine@example.com", invitedBy: { id: "u3", name: "Cy Member" } }),
    invitation({ id: "i2", email: "theirs@example.com" }),
    invitation({ id: "i3", email: "admin@example.com", role: "admin", invitedBy: { id: "u3", name: "Cy Member" } }),
  ]);
  const mine = await screen.findByRole("row", { name: /mine@example.com/ });
  expect(within(mine).getByRole("button", { name: /More actions/ })).toBeVisible();
  expect(within(screen.getByRole("row", { name: /theirs@example.com/ })).queryByRole("button")).toBeNull();
  expect(within(screen.getByRole("row", { name: /admin@example.com/ })).queryByRole("button")).toBeNull();
});

it("the invite dialog offers the Admin role to admins and not to members", async () => {
  setup("u2");
  await userEvent.click(await screen.findByRole("button", { name: "Invite member" }));
  expect(within(screen.getByRole("dialog")).getByRole("radio", { name: /Member/ })).toBeChecked();
  expect(within(screen.getByRole("dialog")).getByRole("radio", { name: /Admin/ })).toBeVisible();
  expect(screen.getByText(/The link works for 7 days, until \d{1,2} [A-Z][a-z]{2} \d{4}\./)).toBeVisible();
});

it("the invite dialog gives a member no role choice", async () => {
  setup("u3");
  await userEvent.click(await screen.findByRole("button", { name: "Invite member" }));
  expect(screen.queryByRole("radio")).toBeNull();
  expect(screen.getByText("They join as a member.")).toBeVisible();
});

it("explains the unconfirmed email in a tooltip on hover", async () => {
  setup("u2", [], [...MEMBERS, UNCONFIRMED]);
  await userEvent.hover(await screen.findByText("Email not confirmed"));
  expect(await screen.findByRole("tooltip")).toHaveTextContent("They can't use Vettora until they open the confirmation link.");
});

it("the invite dialog puts focus in the Email field and sends the chosen role", async () => {
  const writes = setup("u1");
  await userEvent.click(await screen.findByRole("button", { name: "Invite member" }));
  const dialog = await screen.findByRole("dialog");
  await waitFor(() => expect(within(dialog).getByLabelText("Email")).toHaveFocus());
  await userEvent.type(within(dialog).getByLabelText("Email"), "new@example.com");
  await userEvent.click(within(dialog).getByRole("radio", { name: /Admin/ }));
  await userEvent.click(within(dialog).getByRole("button", { name: "Send invitation" }));
  await waitFor(() => expect(writes).toEqual([{ method: "POST", url: "/api/members/invite", body: { email: "new@example.com", role: "admin" } }]));
});
