import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withPlatform, withWorkspace } from "../src/db/client.js";
import { candidates, invitations, projects, usage, users, workspaceActivity, workspaces } from "../src/db/schema.js";
import { countStart } from "../src/usage/service.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const PASSWORD = "correct horse battery";
const DEC = Date.UTC(2026, 11, 9);
const NOV = "2026-11";

describe("platform admin", () => {
  let t: T;
  type Signed = { cookie: string; userId: string; workspaceId: string };
  let ops: Signed;
  let unverified: Signed;

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test", "unverified-ops@example.test"] }, {}, { autoConfirm: false });
    t.clock.now = DEC;
    // Listed in any case: the check ignores case.
    ops = await signup("Ops@Example.test", "Vettora Ops");
    await verify(ops.userId);
    await unlockPlatform(t, ops.cookie);
    unverified = await signup("unverified-ops@example.test", "Unverified Co");
  });
  afterAll(() => t.close());

  async function signup(email: string, companyName: string) {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true },
    });
    expect(res.statusCode).toBe(201);
    return { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
  }
  const verify = (userId: string) =>
    t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
  const get = (url: string, cookie?: string) =>
    t.app.inject({ method: "GET", url, headers: cookie ? { cookie } : {} });
  const reset = (workspaceId: string, cookie?: string) =>
    t.app.inject({
      method: "POST",
      url: `/api/platform/companies/${workspaceId}/reset`,
      headers: cookie ? { cookie } : {},
    });
  const usageRow = async (workspaceId: string, month: string) =>
    (
      await t.adminDb
        .select()
        .from(usage)
        .where(and(eq(usage.workspaceId, workspaceId), eq(usage.month, month)))
    )[0];

  it("lists every company with this month's usage", async () => {
    const a = await signup("owner-a@example.test", "Alpha Co");
    const b = await signup("owner-b@example.test", "Beta Co");
    await t.adminDb.insert(usage).values({ workspaceId: a.workspaceId, month: "2026-12", started: 3, invitesSent: 7 });
    await t.adminDb.insert(usage).values({ workspaceId: a.workspaceId, month: NOV, started: 9, invitesSent: 9 });

    const res = await get("/api/platform/companies", ops.cookie);
    expect(res.statusCode).toBe(200);
    const list = res.json() as Array<{ id: string; name: string }>;
    const names = list.map((c) => c.name);
    expect(names).toEqual([...names].sort((x, y) => x.localeCompare(y)));
    const [wa] = await t.adminDb.select().from(workspaces).where(eq(workspaces.id, a.workspaceId));
    expect(list.find((c) => c.id === a.workspaceId)).toEqual({
      id: a.workspaceId,
      name: "Alpha Co",
      ownerEmail: "owner-a@example.test",
      createdAt: wa!.createdAt.getTime(),
      month: "2026-12",
      started: 3,
      cap: 25,
      invitesSent: 7,
      inviteLimit: 250,
      blocked: false,
      deleted: false,
      lastActiveAt: null,
    });
    expect(list.find((c) => c.id === b.workspaceId)).toMatchObject({
      name: "Beta Co",
      ownerEmail: "owner-b@example.test",
      started: 0,
      invitesSent: 0,
    });
    // Nothing beyond the company and its counts.
    expect(Object.keys(list[0]!).sort()).toEqual(
      ["blocked", "cap", "createdAt", "deleted", "id", "inviteLimit", "invitesSent", "lastActiveAt", "month", "name", "ownerEmail", "started"].sort(),
    );
  });

  it("the company list shows the last active day", async () => {
    const a = await signup("active-a@example.test", "Active Co");
    await t.adminDb.insert(workspaceActivity).values([
      { workspaceId: a.workspaceId, day: "2026-11-30" },
      { workspaceId: a.workspaceId, day: "2026-12-08" },
      { workspaceId: a.workspaceId, day: "2026-12-02" },
    ]);
    const list = (await get("/api/platform/companies", ops.cookie)).json() as Array<{ id: string; lastActiveAt: number | null }>;
    expect(list.find((c) => c.id === a.workspaceId)!.lastActiveAt).toBe(Date.UTC(2026, 11, 8));
  });

  it("reset zeroes one company's counts for the current month only", async () => {
    const a = await signup("reset-a@example.test", "Reset A");
    const b = await signup("reset-b@example.test", "Reset B");
    await t.adminDb.update(workspaces).set({ monthlyCap: 2 }).where(eq(workspaces.id, a.workspaceId));
    await t.adminDb.insert(usage).values([
      { workspaceId: a.workspaceId, month: "2026-12", started: 2, invitesSent: 20, capNotifiedAt: new Date(DEC) },
      { workspaceId: a.workspaceId, month: NOV, started: 5, invitesSent: 6 },
      { workspaceId: b.workspaceId, month: "2026-12", started: 4, invitesSent: 8 },
    ]);
    const full = await withWorkspace(t.db, a.workspaceId, (tx) => countStart(tx, a.workspaceId, DEC));
    expect(full.counted).toBe(false);

    const res = await reset(a.workspaceId, ops.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: a.workspaceId, name: "Reset A", month: "2026-12", started: 0, invitesSent: 0, cap: 2, inviteLimit: 20 });

    expect(await usageRow(a.workspaceId, "2026-12")).toMatchObject({ started: 0, invitesSent: 0, capNotifiedAt: null });
    expect(await usageRow(a.workspaceId, NOV)).toMatchObject({ started: 5, invitesSent: 6 });
    expect(await usageRow(b.workspaceId, "2026-12")).toMatchObject({ started: 4, invitesSent: 8 });

    const again = await withWorkspace(t.db, a.workspaceId, (tx) => countStart(tx, a.workspaceId, DEC));
    expect(again).toEqual({ counted: true, justReached: false });
  });

  it("reset of a company without usage this month answers its zero counts", async () => {
    const c = await signup("reset-c@example.test", "Reset C");
    const res = await reset(c.workspaceId, ops.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: c.workspaceId, started: 0, invitesSent: 0 });
  });

  it("reset usage of a deleted company is rejected with 409", async () => {
    const d = await signup("reset-d@example.test", "Reset D");
    await t.adminDb.insert(usage).values({ workspaceId: d.workspaceId, month: "2026-12", started: 3, invitesSent: 9 });
    await t.adminDb.update(workspaces).set({ status: "deleted" }).where(eq(workspaces.id, d.workspaceId));
    const res = await reset(d.workspaceId, ops.cookie);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This company is deleted." });
    expect(await usageRow(d.workspaceId, "2026-12")).toMatchObject({ started: 3, invitesSent: 9 });
  });

  it("non platform admins get 403", async () => {
    const admin = await signup("company-admin@example.test", "Plain Co");
    await verify(admin.userId);
    await t.adminDb.insert(usage).values({ workspaceId: admin.workspaceId, month: "2026-12", started: 1 });

    for (const [cookie, error] of [
      [admin.cookie, "Not allowed."],
      [unverified.cookie, "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one."],
    ] as const) {
      const list = await get("/api/platform/companies", cookie);
      expect(list.statusCode).toBe(403);
      expect(list.json()).toEqual({ error });
      const res = await reset(admin.workspaceId, cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error });
    }
    expect(await usageRow(admin.workspaceId, "2026-12")).toMatchObject({ started: 1 });
  });

  it("signed-out requests get 401", async () => {
    expect((await get("/api/platform/companies")).statusCode).toBe(401);
    expect((await reset(ops.workspaceId)).statusCode).toBe(401);
  });

  it("unknown company gives 404", async () => {
    for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
      const res = await reset(id, ops.cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Company not found." });
    }
  });

  it("the platform setting does not open candidates, invitations or projects", async () => {
    const a = await signup("hidden@example.test", "Hidden Co");
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId: a.workspaceId, name: "Backend" })
      .returning({ id: projects.id });
    const [c] = await t.adminDb
      .insert(candidates)
      .values({ workspaceId: a.workspaceId, name: "Cara", email: "cara@example.test" })
      .returning({ id: candidates.id });
    await t.adminDb
      .insert(invitations)
      .values({ workspaceId: a.workspaceId, projectId: p!.id, candidateId: c!.id, expiresAt: new Date(DEC) });

    const counts = await withPlatform(t.db, async (tx) => ({
      candidates: (await tx.select().from(candidates)).length,
      invitations: (await tx.select().from(invitations)).length,
      projects: (await tx.select().from(projects)).length,
      workspaces: (await tx.select().from(workspaces)).length,
    }));
    expect(counts).toMatchObject({ candidates: 0, invitations: 0, projects: 0 });
    expect(counts.workspaces).toBeGreaterThan(0);

    // The setting is transaction-local: it is gone in the next transaction.
    const after = await t.db.transaction((tx) => tx.select().from(workspaces));
    expect(after).toHaveLength(0);
    const setting = await t.db.execute<{ v: string | null }>(sql`select current_setting('app.platform_admin', true) as v`);
    expect(setting[0]?.v ?? "").not.toBe("on");
  });

  it("/api/me says platformAdmin only for listed, verified users", async () => {
    const plain = await signup("me-plain@example.test", "Me Co");
    await verify(plain.userId);
    const meOf = async (cookie: string) => (await get("/api/me", cookie)).json() as { platformAdmin: boolean };
    expect((await meOf(ops.cookie)).platformAdmin).toBe(true);
    expect((await meOf(plain.cookie)).platformAdmin).toBe(false);
    expect((await meOf(unverified.cookie)).platformAdmin).toBe(false);
  });
});
