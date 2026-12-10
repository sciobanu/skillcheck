import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmailToken, MEMBER_INVITE_TTL_MS } from "../src/auth/tokens.js";
import { candidates, emailTokens, invitations, memberInvitations, memberships, projects, usage, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";
import { PASSWORD } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;

describe("deleting a workspace", () => {
  let t: T;
  let ops: { cookie: string };
  let n = 0;
  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] });
    ops = await signup("Vettora Ops", "ops@example.test");
    await unlockPlatform(t, ops.cookie);
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const remove = (cookie: string, confirmName: string) =>
    call("DELETE", "/api/workspaces/current", cookie, { confirmName, password: PASSWORD });
  const row = async (id: string) => (await t.adminDb.select().from(workspaces).where(eq(workspaces.id, id)))[0]!;

  async function signup(companyName: string, email = `del${++n}@example.test`) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const out = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, out.userId));
    return out;
  }
  /** A workspace with a member, a project, a candidate with an invitation, usage, a logo and a notice. */
  async function fullWorkspace(name: string) {
    const owner = await signup(name);
    const memberEmail = `del-member${n}@example.test`;
    expect((await call("POST", "/api/members/invite", owner.cookie, { email: memberEmail })).statusCode).toBe(201);
    const mail = t.mailer.sent.filter((m) => m.to === memberEmail).at(-1)!;
    const joined = await call("POST", "/api/members/accept", undefined, { token: tokenIn(mail.text), name: "Max", password: PASSWORD });
    expect(joined.statusCode).toBe(200);
    const project = (await call("POST", "/api/projects", owner.cookie, { name: "Backend" })).json() as { id: string };
    const candidate = (await call("POST", "/api/candidates", owner.cookie, { name: "Bea Lane", email: "bea@example.test" })).json() as {
      id: string;
    };
    await t.adminDb.insert(invitations).values({
      workspaceId: owner.workspaceId,
      projectId: project.id,
      candidateId: candidate.id,
      expiresAt: new Date(t.clock.now + 86400000),
    });
    await t.adminDb.insert(usage).values({ workspaceId: owner.workspaceId, month: "2026-12", started: 3 });
    await t.adminDb
      .update(workspaces)
      .set({ logo: { hash: "0123456789abcdef", type: "image/png", data: "AA==" }, privacyNotice: "Our notice." })
      .where(eq(workspaces.id, owner.workspaceId));
    return { owner, member: { cookie: cookieOf(joined) } };
  }
  const me = async (cookie: string) =>
    (await call("GET", "/api/me", cookie)).json() as { workspaces: Array<{ id: string }>; currentWorkspaceId: string | null };

  it("the owner deletes the workspace and its data", async () => {
    const { owner } = await fullWorkspace("Gone Co");
    // A pending invitation besides the used one, and a legacy emailed one.
    expect((await call("POST", "/api/members/invite", owner.cookie, { email: "pending@example.test" })).statusCode).toBe(201);
    const id = owner.workspaceId;
    await createEmailToken(t.adminDb, "member_invite", { email: "legacy@example.test", workspaceId: id }, MEMBER_INVITE_TTL_MS, t.clock.now);
    expect(await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.workspaceId, id))).toHaveLength(2);
    t.clock.now += 60_000;
    const res = await remove(owner.cookie, "Gone Co");
    expect(res.statusCode).toBe(204);

    expect(await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(emailTokens).where(eq(emailTokens.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(projects).where(eq(projects.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(usage).where(eq(usage.workspaceId, id))).toEqual([]);
    expect(await t.adminDb.select().from(memberships).where(eq(memberships.workspaceId, id))).toEqual([]);
    expect(await row(id)).toMatchObject({ name: "Gone Co", status: "deleted", logo: null, privacyNotice: "" });
    expect((await row(id)).deletedAt?.getTime()).toBe(t.clock.now);
  });

  it("a wrong name is refused", async () => {
    const { owner } = await fullWorkspace("Kept Co");
    for (const name of ["Kept", "kept co", ""]) {
      const res = await remove(owner.cookie, name);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "Type the organization name to confirm." });
    }
    expect(await row(owner.workspaceId)).toMatchObject({ status: "active", deletedAt: null });
    expect(await t.adminDb.select().from(projects).where(eq(projects.workspaceId, owner.workspaceId))).toHaveLength(1);
  });

  it("a member who isn't the owner can't delete", async () => {
    const { owner, member } = await fullWorkspace("Owned Co");
    const res = await remove(member.cookie, "Owned Co");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Only the owner can do this." });
    expect((await row(owner.workspaceId)).status).toBe("active");
    expect(await t.adminDb.select().from(memberships).where(eq(memberships.workspaceId, owner.workspaceId))).toHaveLength(2);
  });

  it("members no longer see the deleted workspace", async () => {
    const { owner, member } = await fullWorkspace("Vanished Co");
    expect((await remove(owner.cookie, "Vanished Co")).statusCode).toBe(204);
    for (const cookie of [owner.cookie, member.cookie]) {
      expect(await me(cookie)).toMatchObject({ workspaces: [], currentWorkspaceId: null });
      expect((await call("GET", "/api/projects", cookie)).statusCode).toBe(403);
      const sw = await call("POST", "/api/workspaces/current", cookie, { workspaceId: owner.workspaceId });
      expect(sw.statusCode).toBe(403);
    }
    // It is no longer anyone's current workspace, so it can't be deleted twice.
    expect((await remove(owner.cookie, "Vanished Co")).statusCode).toBe(403);
  });

  it("the platform list marks it deleted", async () => {
    const { owner } = await fullWorkspace("Listed Co");
    expect((await remove(owner.cookie, "Listed Co")).statusCode).toBe(204);
    const list = (await call("GET", "/api/platform/companies", ops.cookie)).json() as Array<{
      id: string;
      deleted: boolean;
      blocked: boolean;
    }>;
    expect(list.find((c) => c.id === owner.workspaceId)).toMatchObject({ deleted: true, blocked: false });
    expect(list.find((c) => c.id !== owner.workspaceId && c.deleted === false)).toBeDefined();

    // Blocking or unblocking never brings a deleted company back.
    for (const action of ["block", "unblock"]) {
      const res = await call("POST", `/api/platform/companies/${owner.workspaceId}/${action}`, ops.cookie);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "This company is deleted." });
    }
    expect((await row(owner.workspaceId)).status).toBe("deleted");
  });

  it("a block that reads the company before a deletion commits still can't bring it back", async () => {
    const { owner } = await fullWorkspace("Racing Co");
    const id = owner.workspaceId;
    let block: Promise<{ statusCode: number; json(): unknown }> | undefined;
    await t.adminDb.transaction(async (tx) => {
      // The deletion holds the row: the block reads the company as active, then its UPDATE waits on the lock.
      await tx.update(workspaces).set({ status: "deleted", deletedAt: new Date(t.clock.now) }).where(eq(workspaces.id, id));
      block = call("POST", `/api/platform/companies/${id}/block`, ops.cookie);
      for (;;) {
        const waiting = await t.adminDb.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'update "workspaces"%'`,
        );
        if (waiting[0]!.n > 0) break;
        await new Promise((r) => setTimeout(r, 20));
      }
    });
    const res = await block!;
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This company is deleted." });
    expect((await row(id)).status).toBe("deleted");
  });
});
