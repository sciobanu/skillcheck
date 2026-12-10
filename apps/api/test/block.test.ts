import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { candidates, invitations, projects, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";
import { PASSWORD, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;
const BLOCKED = "This organization's access is blocked.";

describe("platform admin blocks a company", () => {
  let t: T;
  let ops: { cookie: string; userId: string; workspaceId: string };
  let n = 0;
  const logs: Array<{ obj: unknown; msg: string }> = [];

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] });
    // Routes and hooks can still be added before the first request.
    t.app.addHook("onRequest", async (req) => {
      const info = req.log.info.bind(req.log);
      req.log.info = ((obj: unknown, msg?: string) => {
        if (typeof msg === "string" && msg.startsWith("platform admin")) logs.push({ obj, msg });
        return info(obj as object, msg);
      }) as typeof req.log.info;
    });
    ops = await signup("ops@example.test", "Vettora Ops");
    await unlockPlatform(t, ops.cookie);
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;
  const me = async (cookie: string) =>
    (await call("GET", "/api/me", cookie)).json() as {
      workspaces: Array<{ id: string }>;
      currentWorkspaceId: string | null;
      blockedOwned: Array<{ id: string; name: string }>;
    };

  async function signup(email: string, companyName = `Company ${++n}`) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const out = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, out.userId));
    return out;
  }
  const block = (workspaceId: string, cookie = ops.cookie) =>
    call("POST", `/api/platform/companies/${workspaceId}/block`, cookie);
  const unblock = (workspaceId: string, cookie = ops.cookie) =>
    call("POST", `/api/platform/companies/${workspaceId}/unblock`, cookie);
  const statusOf = async (workspaceId: string) =>
    (await t.adminDb.select().from(workspaces).where(eq(workspaces.id, workspaceId)))[0]!.status;
  /** Invites `email` into the owner's workspace and returns the invitation token. */
  async function inviteToken(ownerCookie: string, email: string) {
    expect((await call("POST", "/api/members/invite", ownerCookie, { email })).statusCode).toBe(201);
    return tokenIn(lastMailTo(email).text);
  }

  it("block and unblock answer the company, show in the list and are logged", async () => {
    const a = await signup("block-a@example.test", "Block A");
    const res = await block(a.workspaceId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: a.workspaceId, name: "Block A", blocked: true });
    expect(await statusOf(a.workspaceId)).toBe("blocked");
    expect(logs.at(-1)).toEqual({
      obj: { platformAdminId: ops.userId, workspaceId: a.workspaceId },
      msg: "platform admin blocked a company",
    });
    const list = (await call("GET", "/api/platform/companies", ops.cookie)).json() as Array<{ id: string; blocked: boolean }>;
    expect(list.find((c) => c.id === a.workspaceId)?.blocked).toBe(true);
    expect(list.find((c) => c.id === ops.workspaceId)?.blocked).toBe(false);

    const back = await unblock(a.workspaceId);
    expect(back.statusCode).toBe(200);
    expect(back.json()).toMatchObject({ id: a.workspaceId, blocked: false });
    expect(await statusOf(a.workspaceId)).toBe("active");
    expect(logs.at(-1)).toEqual({
      obj: { platformAdminId: ops.userId, workspaceId: a.workspaceId },
      msg: "platform admin unblocked a company",
    });
  });

  it("non platform admins get 403, signed-out 401, unknown company 404", async () => {
    const plain = await signup("block-plain@example.test");
    for (const fn of [block, unblock]) {
      const res = await fn(plain.workspaceId, plain.cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Not allowed." });
      expect((await call("POST", `/api/platform/companies/${plain.workspaceId}/block`)).statusCode).toBe(401);
      for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
        const r = await fn(id);
        expect(r.statusCode).toBe(404);
        expect(r.json()).toEqual({ error: "Company not found." });
      }
    }
    expect(await statusOf(plain.workspaceId)).toBe("active");
  });

  it("a member of a blocked company loses all access to it until it is unblocked", async () => {
    const owner = await signup("blocked-owner@example.test", "Blocked Co");
    const created = await call("POST", "/api/projects", owner.cookie, { name: "Backend" });
    expect(created.statusCode).toBe(201);
    expect((await me(owner.cookie)).currentWorkspaceId).toBe(owner.workspaceId);

    expect((await block(owner.workspaceId)).statusCode).toBe(200);

    // Exactly like a member who was removed: no workspace, no current workspace, no data.
    expect(await me(owner.cookie)).toMatchObject({ workspaces: [], currentWorkspaceId: null });
    for (const url of ["/api/projects", "/api/candidates", "/api/members", "/api/usage"]) {
      const res = await call("GET", url, owner.cookie);
      expect(res.statusCode, url).toBe(403);
      expect(res.body).not.toContain("Backend");
    }
    expect((await call("POST", "/api/projects", owner.cookie, { name: "Sneaky" })).statusCode).toBe(403);
    expect((await call("POST", "/api/members/invite", owner.cookie, { email: "late@example.test" })).statusCode).toBe(403);

    const sw = await call("POST", "/api/workspaces/current", owner.cookie, { workspaceId: owner.workspaceId });
    expect(sw.statusCode).toBe(403);
    expect(sw.json()).toEqual({ error: BLOCKED });

    // A fresh sign-in gets no current workspace either.
    const signin = await call("POST", "/api/auth/signin", undefined, { email: "blocked-owner@example.test", password: PASSWORD });
    expect(signin.statusCode).toBe(200);
    expect(await me(cookieOf(signin))).toMatchObject({ workspaces: [], currentWorkspaceId: null });

    // Unblocking restores everything; nothing was deleted.
    expect((await unblock(owner.workspaceId)).statusCode).toBe(200);
    expect((await me(owner.cookie)).currentWorkspaceId).toBe(owner.workspaceId);
    const list = await call("GET", "/api/projects", owner.cookie);
    expect(list.statusCode).toBe(200);
    expect(list.body).toContain("Backend");
  });

  it("a member of a blocked and an active company keeps the active one", async () => {
    const blockedOwner = await signup("multi-blocked@example.test", "Gone Co");
    const activeOwner = await signup("multi-active@example.test", "Live Co");
    const both = await signup("multi-member@example.test", "Own Co");
    for (const owner of [blockedOwner, activeOwner]) {
      const token = await inviteToken(owner.cookie, "multi-member@example.test");
      expect((await call("POST", "/api/members/accept", both.cookie, { token })).statusCode).toBe(200);
    }
    // The session is now on Live Co; switch to Gone Co, then block it.
    expect((await call("POST", "/api/workspaces/current", both.cookie, { workspaceId: blockedOwner.workspaceId })).statusCode).toBe(200);
    expect((await block(blockedOwner.workspaceId)).statusCode).toBe(200);

    const m = await me(both.cookie);
    expect(m.currentWorkspaceId).toBeNull();
    expect(m.workspaces.map((w) => w.id).sort()).toEqual([both.workspaceId, activeOwner.workspaceId].sort());
    expect((await call("GET", "/api/projects", both.cookie)).statusCode).toBe(403);

    // The fallback the web app makes: switch to an active company, which works in full.
    expect((await call("POST", "/api/workspaces/current", both.cookie, { workspaceId: activeOwner.workspaceId })).statusCode).toBe(200);
    expect((await call("GET", "/api/projects", both.cookie)).statusCode).toBe(200);
    expect((await call("GET", "/api/members", both.cookie)).statusCode).toBe(200);

    // Signing in lands on an active company, never the blocked one, even if its membership is the oldest.
    await t.adminDb.update(workspaces).set({ status: "blocked" }).where(eq(workspaces.id, both.workspaceId));
    const signin = await call("POST", "/api/auth/signin", undefined, { email: "multi-member@example.test", password: PASSWORD });
    expect((await me(cookieOf(signin))).currentWorkspaceId).toBe(activeOwner.workspaceId);
  });

  it("an invitation into a blocked company cannot be accepted, and works again after unblock", async () => {
    const owner = await signup("invite-blocked@example.test", "Invite Co");
    const newToken = await inviteToken(owner.cookie, "newcomer@example.test");
    const existing = await signup("existing-joiner@example.test");
    const existingToken = await inviteToken(owner.cookie, "existing-joiner@example.test");
    expect((await block(owner.workspaceId)).statusCode).toBe(200);

    const fresh = await call("POST", "/api/members/accept", undefined, { token: newToken, name: "Nia", password: PASSWORD });
    expect(fresh.statusCode).toBe(403);
    expect(fresh.json()).toEqual({ error: BLOCKED });
    const known = await call("POST", "/api/members/accept", existing.cookie, { token: existingToken });
    expect(known.statusCode).toBe(403);
    expect(known.json()).toEqual({ error: BLOCKED });
    expect((await me(existing.cookie)).workspaces.map((w) => w.id)).toEqual([existing.workspaceId]);

    // The invitation was not used up.
    expect((await unblock(owner.workspaceId)).statusCode).toBe(200);
    expect((await call("POST", "/api/members/accept", existing.cookie, { token: existingToken })).statusCode).toBe(200);
  });

  it("a platform admin who is a member of a blocked company loses it as a member but keeps the Platform page", async () => {
    expect((await block(ops.workspaceId)).statusCode).toBe(200);
    expect(await me(ops.cookie)).toMatchObject({ workspaces: [], currentWorkspaceId: null });
    expect((await call("GET", "/api/projects", ops.cookie)).statusCode).toBe(403);
    expect((await call("GET", "/api/platform/companies", ops.cookie)).statusCode).toBe(200);
    expect((await unblock(ops.workspaceId)).statusCode).toBe(200);
  });

  describe("the owner of a blocked company can still erase candidates", () => {
    const eraseIn = (workspaceId: string, cookie: string | undefined, email: string) =>
      call("POST", `/api/workspaces/${workspaceId}/erase-candidate`, cookie, { email });
    /** A candidate with one invitation, added while the company is active. */
    async function candidate(ws: { cookie: string; workspaceId: string }, email: string) {
      const res = await call("POST", "/api/candidates", ws.cookie, { name: "Bea Lane", email });
      expect(res.statusCode).toBe(201);
      const id = res.json().id as string;
      const [p] = await t.adminDb.insert(projects).values({ workspaceId: ws.workspaceId, name: "Support" }).returning();
      await t.adminDb
        .insert(invitations)
        .values({ workspaceId: ws.workspaceId, projectId: p!.id, candidateId: id, expiresAt: new Date(t.clock.now + 86400000) });
      return id;
    }
    const exists = async (id: string) => (await t.adminDb.select().from(candidates).where(eq(candidates.id, id))).length === 1;

    it("erases the candidate with their invitations, answers the same for an unknown email, and nothing else", async () => {
      const owner = await signup("erase-blocked-owner@example.test", "Erase Co");
      const bea = await candidate(owner, "bea.lane@example.test");
      const other = await candidate(owner, "cid@example.test");
      expect((await block(owner.workspaceId)).statusCode).toBe(200);

      const res = await eraseIn(owner.workspaceId, owner.cookie, " BEA.LANE@example.TEST ");
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
      expect(await exists(bea)).toBe(false);
      expect(await t.adminDb.select().from(invitations).where(eq(invitations.candidateId, bea))).toEqual([]);
      expect(await exists(other)).toBe(true);

      const unknown = await eraseIn(owner.workspaceId, owner.cookie, "nobody@example.test");
      expect(unknown.statusCode).toBe(200);
      expect(unknown.json()).toEqual({ ok: true });
      expect((await eraseIn(owner.workspaceId, owner.cookie, "not an email")).statusCode).toBe(400);
      expect((await eraseIn(owner.workspaceId, undefined, "cid@example.test")).statusCode).toBe(401);
      expect(await exists(other)).toBe(true);
      // Still blocked for everything else.
      expect((await call("GET", "/api/candidates", owner.cookie)).statusCode).toBe(403);
      expect(await statusOf(owner.workspaceId)).toBe("blocked");
    });

    it("doesn't reach another workspace", async () => {
      const a = await signup("erase-reach-a@example.test", "Reach A");
      const b = await signup("erase-reach-b@example.test", "Reach B");
      const inA = await candidate(a, "same@example.test");
      const inB = await candidate(b, "same@example.test");
      expect((await block(a.workspaceId)).statusCode).toBe(200);
      expect((await block(b.workspaceId)).statusCode).toBe(200);
      expect((await eraseIn(a.workspaceId, a.cookie, "same@example.test")).statusCode).toBe(200);
      expect(await exists(inA)).toBe(false);
      expect(await exists(inB)).toBe(true);
      // Nor with another company's id: a non-member gets the same 404 as for an unknown id.
      const res = await eraseIn(b.workspaceId, a.cookie, "same@example.test");
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Not found" });
      expect(await exists(inB)).toBe(true);
    });

    it("a member who isn't the owner gets 403", async () => {
      const owner = await signup("erase-member-owner@example.test", "Member Co");
      const member = await signup("erase-member@example.test");
      const token = await inviteToken(owner.cookie, "erase-member@example.test");
      expect((await call("POST", "/api/members/accept", member.cookie, { token })).statusCode).toBe(200);
      const bea = await candidate(owner, "bea@example.test");
      expect((await block(owner.workspaceId)).statusCode).toBe(200);

      const res = await eraseIn(owner.workspaceId, member.cookie, "bea@example.test");
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Only the owner can do this." });
      expect(await exists(bea)).toBe(true);
    });

    it("the owner can't use it on an active company, a deleted one or an unknown id", async () => {
      const owner = await signup("erase-active-owner@example.test", "Active Co");
      const bea = await candidate(owner, "bea@example.test");
      const active = await eraseIn(owner.workspaceId, owner.cookie, "bea@example.test");
      expect(active.statusCode).toBe(403);
      expect(active.json()).toEqual({ error: "Use Candidates › Delete by email for an organization that isn't blocked." });
      expect(await exists(bea)).toBe(true);

      const gone = await signup("erase-deleted-owner@example.test", "Deleted Co");
      expect((await block(gone.workspaceId)).statusCode).toBe(200);
      await t.adminDb.update(workspaces).set({ status: "deleted", deletedAt: new Date(t.clock.now) }).where(eq(workspaces.id, gone.workspaceId));
      expect((await eraseIn(gone.workspaceId, gone.cookie, "bea@example.test")).statusCode).toBe(404);

      for (const id of ["00000000-0000-4000-8000-000000000000", "not-a-uuid"]) {
        const res = await eraseIn(id, owner.cookie, "bea@example.test");
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: "Not found" });
      }
    });

    it("/api/me lists blocked companies the user owns, never active, deleted or merely joined ones", async () => {
      const owner = await signup("listed-owner@example.test", "Listed Co");
      const member = await signup("listed-member@example.test", "Member Own Co");
      const token = await inviteToken(owner.cookie, "listed-member@example.test");
      expect((await call("POST", "/api/members/accept", member.cookie, { token })).statusCode).toBe(200);
      expect((await me(owner.cookie)).blockedOwned).toEqual([]);

      expect((await block(owner.workspaceId)).statusCode).toBe(200);
      expect((await me(owner.cookie)).blockedOwned).toEqual([{ id: owner.workspaceId, name: "Listed Co" }]);
      expect((await me(member.cookie)).blockedOwned).toEqual([]);

      // Deleted (membership kept here, to check the status filter on its own).
      await t.adminDb.update(workspaces).set({ status: "deleted", deletedAt: new Date(t.clock.now) }).where(eq(workspaces.id, owner.workspaceId));
      expect((await me(owner.cookie)).blockedOwned).toEqual([]);
    });
  });

  describe("candidates are unaffected", () => {
    const { setup, take, begin, attemptsOf } = takeKit(() => t);

    it("a blocked company's candidate opens the link, begins and submits", async () => {
      // A cap of 1: this start reaches it, so the take flow also sends its cap mail.
      const s = await setup(0, 1);
      expect((await block(s.workspaceId)).statusCode).toBe(200);

      expect((await take(s.token)).statusCode).toBe(200);
      const sent = t.mailer.sent.length;
      const b = await begin(s.token);
      expect(b.statusCode).toBe(201);
      expect(t.mailer.sent.slice(sent).map((m) => m.subject)).toEqual([
        "Acme Hiring reached this month's limit of 1 candidates",
      ]);
      const [attempt] = await attemptsOf(s.workspaceId);
      const sections = attempt!.drawn.sections.length;
      for (let i = 0; i < sections - 1; i++) {
        const next = await t.app.inject({ method: "POST", url: `/api/take/${s.token}/next`, payload: { sectionIndex: i } });
        expect(next.statusCode).toBe(200);
      }
      const done = await t.app.inject({ method: "POST", url: `/api/take/${s.token}/submit`, payload: { sectionIndex: sections - 1 } });
      expect(done.statusCode).toBe(200);
      expect(done.json()).toMatchObject({ status: "submitted" });
    });
  });
});
