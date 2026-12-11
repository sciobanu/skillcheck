import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { companyInvitations, memberships, platformEvents, referrals, sessions, users, workspaces } from "../src/db/schema.js";
import type { PlatformUser, UserPage } from "../src/platform/users.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";
import { PASSWORD } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };
const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;

const NOW = Date.UTC(2026, 11, 10, 12);

describe("platform: all users", () => {
  let t: T;
  let ops: string;

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] }, {}, { autoConfirm: false });
    t.clock.now = NOW;
    ops = (await signup("ops@example.test", "Ops", "Vettora Ops")).cookie;
    await unlockPlatform(t, ops);
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function signup(email: string, name: string, companyName: string, verified = true) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name, email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const { userId, workspaceId } = res.json() as { userId: string; workspaceId: string };
    if (verified) await t.adminDb.update(users).set({ emailVerifiedAt: new Date(NOW) }).where(eq(users.id, userId));
    return { cookie: cookieOf(res), userId, workspaceId };
  }
  const join = (workspaceId: string, userId: string, role: "admin" | "member" = "member") =>
    t.adminDb.insert(memberships).values({ workspaceId, userId, role });
  const signIn = (email: string) => call("POST", "/api/auth/signin", undefined, { email, password: PASSWORD });
  const page = async (query = "") => (await call("GET", `/api/platform/users${query}`, ops)).json() as UserPage;
  const rowOf = async (email: string) => (await page(`?q=${encodeURIComponent(email)}`)).rows.find((u) => u.email === email)!;

  it("only the platform admin can list or act on users", async () => {
    const someone = await signup("someone@example.test", "Some One", "Someone Co");
    expect((await call("GET", "/api/platform/users", someone.cookie)).statusCode).toBe(403);
    expect((await call("POST", `/api/platform/users/${someone.userId}/block`, someone.cookie)).statusCode).toBe(403);
    expect((await call("GET", "/api/platform/users")).statusCode).toBe(401);
  });

  it("lists everyone with their companies, status and counts; filters and searches", async () => {
    const maya = await signup("maya@northwind.example", "Maya Lind", "Northwind Hiring");
    const harbor = await signup("ines@harbor.example", "Ines Costa", "Harbor & Pine");
    await join(harbor.workspaceId, maya.userId, "member");
    await signup("jordan@brightwave.example", "Jordan Reyes", "Brightwave Retail", false);

    const all = await page();
    expect(all.counts).toEqual({ all: 5, active: 4, unverified: 1, blocked: 0 });
    expect(all.total).toBe(5);
    const m = all.rows.find((u) => u.email === "maya@northwind.example")!;
    expect(m).toMatchObject({ name: "Maya Lind", status: "active", platformAdmin: false });
    expect(m.companies).toEqual([
      { id: harbor.workspaceId, name: "Harbor & Pine", role: "member", members: 2 },
      { id: maya.workspaceId, name: "Northwind Hiring", role: "owner", members: 1 },
    ]);
    expect(all.rows.find((u) => u.email === "ops@example.test")!.platformAdmin).toBe(true);

    const unverified = await page("?status=unverified");
    expect(unverified.rows.map((u) => u.email)).toEqual(["jordan@brightwave.example"]);
    expect(unverified.total).toBe(1);
    // A company name finds its members.
    expect((await page("?q=harbor")).rows.map((u) => u.email).sort()).toEqual(["ines@harbor.example", "maya@northwind.example"]);
    expect((await page("?q=LIND")).rows.map((u) => u.email)).toEqual(["maya@northwind.example"]);
  });

  it("records when a person last used the app", async () => {
    const res = await signIn("ines@harbor.example");
    t.clock.now = NOW + 60_000;
    await call("GET", "/api/me", cookieOf(res));
    expect((await rowOf("ines@harbor.example")).lastSeenAt).toBe(NOW + 60_000);
    t.clock.now = NOW;
  });

  it("blocking signs the person out everywhere and stops sign-in; unblocking restores it", async () => {
    const res = await signIn("maya@northwind.example");
    const cookie = cookieOf(res);
    const maya = await rowOf("maya@northwind.example");

    const blocked = await call("POST", `/api/platform/users/${maya.id}/block`, ops);
    expect(blocked.statusCode).toBe(200);
    expect((blocked.json() as PlatformUser).status).toBe("blocked");
    expect(await t.adminDb.select().from(sessions).where(eq(sessions.userId, maya.id))).toEqual([]);
    expect((await call("GET", "/api/me", cookie)).statusCode).toBe(401);
    const again = await signIn("maya@northwind.example");
    expect(again.statusCode).toBe(403);
    expect(again.json()).toEqual({ error: "This account is blocked." });
    // Their company keeps running.
    const [ws] = await t.adminDb.select().from(workspaces).where(eq(workspaces.name, "Northwind Hiring"));
    expect(ws!.status).toBe("active");
    expect((await page("?status=blocked")).rows.map((u) => u.email)).toEqual(["maya@northwind.example"]);

    const unblocked = await call("POST", `/api/platform/users/${maya.id}/unblock`, ops);
    expect((unblocked.json() as PlatformUser).status).toBe("active");
    expect((await signIn("maya@northwind.example")).statusCode).toBe(200);

    const kinds = (await t.adminDb.select().from(platformEvents)).map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining(["platform.user_blocked", "platform.user_unblocked"]));
  });

  it("refuses to block or delete yourself, another platform admin, or an unknown user", async () => {
    const me = await rowOf("ops@example.test");
    expect((await call("POST", `/api/platform/users/${me.id}/block`, ops)).statusCode).toBe(403);
    expect((await call("DELETE", `/api/platform/users/${me.id}`, ops, { confirmEmail: "ops@example.test" })).statusCode).toBe(403);
    expect((await call("POST", "/api/platform/users/not-an-id/block", ops)).statusCode).toBe(404);
    expect((await call("POST", "/api/platform/users/00000000-0000-4000-8000-000000000000/block", ops)).statusCode).toBe(404);
  });

  it("an owner of a company with other members can't be deleted", async () => {
    const ines = await rowOf("ines@harbor.example");
    const res = await call("DELETE", `/api/platform/users/${ines.id}`, ops, { confirmEmail: "ines@harbor.example" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "Ines Costa is the owner of Harbor & Pine. Make another member the owner first." });
    expect((await rowOf("ines@harbor.example")).companies).toHaveLength(1);
  });

  it("deleting needs the typed email, removes the person everywhere and deletes companies they were alone in", async () => {
    const maya = await rowOf("maya@northwind.example");
    // Invitations that carry her address, kept by the platform.
    const [harborWs] = await t.adminDb.select().from(workspaces).where(eq(workspaces.name, "Harbor & Pine"));
    await t.adminDb.insert(companyInvitations).values({
      email: "maya@northwind.example",
      companyName: "Northwind Hiring",
      expiresAt: new Date(t.clock.now + 86_400_000),
    });
    await t.adminDb.insert(referrals).values({ referrerWorkspaceId: harborWs!.id, email: "Maya@northwind.example", sentAt: new Date(t.clock.now) });
    const wrong = await call("DELETE", `/api/platform/users/${maya.id}`, ops, { confirmEmail: "maya@example.test" });
    expect(wrong.statusCode).toBe(400);

    const res = await call("DELETE", `/api/platform/users/${maya.id}`, ops, { confirmEmail: " Maya@Northwind.example " });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ companiesDeleted: ["Northwind Hiring"] });

    const [row] = await t.adminDb.select().from(users).where(eq(users.id, maya.id));
    expect(row).toMatchObject({ name: "Deleted user", email: `deleted-${maya.id}@deleted.invalid`, passwordHash: "!" });
    expect(row!.deletedAt).not.toBeNull();
    expect(await t.adminDb.select().from(companyInvitations).where(eq(companyInvitations.email, "maya@northwind.example"))).toEqual([]);
    expect(await t.adminDb.select().from(referrals).where(eq(referrals.email, "maya@northwind.example"))).toEqual([]);
    expect(await t.adminDb.select().from(memberships).where(eq(memberships.userId, maya.id))).toEqual([]);
    const [northwind] = await t.adminDb.select().from(workspaces).where(eq(workspaces.name, "Northwind Hiring"));
    expect(northwind!.status).toBe("deleted");
    const [harbor] = await t.adminDb.select().from(workspaces).where(eq(workspaces.name, "Harbor & Pine"));
    expect(harbor!.status).toBe("active");

    expect((await page()).rows.map((u) => u.email)).not.toContain(`deleted-${maya.id}@deleted.invalid`);
    expect((await signIn("maya@northwind.example")).statusCode).toBe(401);
    const [event] = await t.adminDb.select().from(platformEvents).where(eq(platformEvents.kind, "platform.user_deleted"));
    expect(JSON.stringify(event)).not.toMatch(/maya/i);
    // The same address can sign up again as a new person.
    await signup("maya@northwind.example", "Maya Lind", "Northwind Again");
  });

  it("the activity log shows a deleted person as unknown", async () => {
    const res = await call("GET", "/api/platform/activity?type=account&q=maya", ops);
    const rows = (res.json() as { rows: Array<{ userName: string | null; userEmail: string | null }> }).rows;
    // Only the new account's events match; the deleted one's show no name or address.
    expect(rows.every((r) => r.userEmail === "maya@northwind.example")).toBe(true);
    const all = (await call("GET", "/api/platform/activity?type=account", ops)).json() as { rows: Array<{ userName: string | null }> };
    expect(all.rows.some((r) => r.userName === null)).toBe(true);
    expect(JSON.stringify(all.rows)).not.toContain("deleted.invalid");
  });
});
