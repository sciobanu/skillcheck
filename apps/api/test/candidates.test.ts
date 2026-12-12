import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { gradeAttempt } from "@skillcheck/engine";
import { attempts, candidates, invitations, projects, reviews, users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD as TAKE_PASSWORD, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const PASSWORD = "correct horse battery";
const NOT_FOUND = { error: "Candidate not found." };
const NO_ATTEMPTS = { opensAt: null, coordinator: null, attempts: 0, retakesLeft: 1, score: null, submittedAt: null, decision: null };
const TAKEN = { error: "A candidate with this email already exists." };

describe("candidates", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  async function signup(email: string) {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Acme",
      name: "Ana",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === "sc_session");
    return { cookie: `sc_session=${c!.value}`, ...(res.json() as { workspaceId: string }) };
  }
  const create = (cookie: string, body: object) => call("POST", "/api/candidates", cookie, body);

  it("creates, lists, edits and deletes a candidate", async () => {
    const { cookie } = await signup("c1@example.com");
    const res = await create(cookie, { name: "  Bea Lane  ", email: " Bea@Example.test ", extraTime: 25 });
    expect(res.statusCode).toBe(201);
    const c = res.json();
    expect(c).toEqual({
      id: c.id,
      name: "Bea Lane",
      email: "Bea@Example.test",
      extraTime: 25,
      createdAt: t.clock.now,
      invitations: [],
    });

    expect((await call("GET", "/api/candidates", cookie)).json()).toEqual([c]);

    const patched = await call("PATCH", `/api/candidates/${c.id}`, cookie, { name: "Bea L.", extraTime: 0 });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toEqual({ ...c, name: "Bea L.", extraTime: 0 });

    expect((await call("DELETE", `/api/candidates/${c.id}`, cookie)).statusCode).toBe(204);
    expect((await call("GET", "/api/candidates", cookie)).json()).toEqual([]);
    const gone = await call("DELETE", `/api/candidates/${c.id}`, cookie);
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toEqual(NOT_FOUND);
  });

  it("a name with control characters is refused (it would reach email subjects)", async () => {
    const { cookie } = await signup("c1-control@example.com");
    const res = await create(cookie, { name: "Bea\r\nBcc: someone@example.test", email: "bea@example.test" });
    expect(res.statusCode).toBe(400);
    const ok = (await create(cookie, { name: "Bea", email: "bea@example.test" })).json();
    expect((await call("PATCH", `/api/candidates/${ok.id}`, cookie, { name: "Bea\u0007" })).statusCode).toBe(400);
  });

  it("extra time defaults to 0 and a malformed id is a 404", async () => {
    const { cookie } = await signup("c1b@example.com");
    const c = (await create(cookie, { name: "Cy", email: "cy@example.test" })).json();
    expect(c.extraTime).toBe(0);
    const res = await call("PATCH", "/api/candidates/not-a-uuid", cookie, { name: "X" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(NOT_FOUND);
  });

  it("lists candidates by name with their invitations by project name and state", async () => {
    const { cookie, workspaceId } = await signup("c1c@example.com");
    const zed = (await create(cookie, { name: "Zed", email: "zed@example.test" })).json();
    const abe = (await create(cookie, { name: "Abe", email: "abe@example.test" })).json();
    const now = t.clock.now;
    const mkProject = async (name: string) => {
      const [p] = await t.adminDb.insert(projects).values({ workspaceId, name }).returning();
      return p!.id;
    };
    const pB = await mkProject("B project");
    const pA = await mkProject("A project");
    const pC = await mkProject("C project");
    const inv = (projectId: string, sentAt: number | null, expiresAt: number) => ({
      workspaceId,
      projectId,
      candidateId: abe.id,
      sentAt: sentAt === null ? null : new Date(sentAt),
      expiresAt: new Date(expiresAt),
    });
    await t.adminDb
      .insert(invitations)
      .values([inv(pB, null, now + 1000), inv(pA, now - 500, now + 1000), inv(pC, now - 500, now)]);

    const list = (await call("GET", "/api/candidates", cookie)).json();
    expect(list.map((c: { id: string }) => c.id)).toEqual([abe.id, zed.id]);
    expect(list[0].invitations).toEqual([
      { id: expect.any(String), projectId: pA, projectName: "A project", state: "invited", sentAt: now - 500, expiresAt: now + 1000, ...NO_ATTEMPTS },
      { id: expect.any(String), projectId: pB, projectName: "B project", state: "not_sent", sentAt: null, expiresAt: now + 1000, ...NO_ATTEMPTS },
      { id: expect.any(String), projectId: pC, projectName: "C project", state: "expired", sentAt: now - 500, expiresAt: now, ...NO_ATTEMPTS },
    ]);
    expect(list[1].invitations).toEqual([]);
  });

  it("email is unique per workspace ignoring case", async () => {
    const { cookie } = await signup("c2@example.com");
    const other = await signup("c2b@example.com");
    const a = (await create(cookie, { name: "Ana", email: "ana@example.test" })).json();
    const dup = await create(cookie, { name: "Ana 2", email: "Ana@Example.test" });
    expect(dup.statusCode).toBe(409);
    expect(dup.json()).toEqual(TAKEN);

    const b = (await create(cookie, { name: "Bob", email: "bob@example.test" })).json();
    const clash = await call("PATCH", `/api/candidates/${b.id}`, cookie, { email: "ANA@example.test" });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toEqual(TAKEN);
    // Changing only the case of one's own email is fine.
    const same = await call("PATCH", `/api/candidates/${a.id}`, cookie, { email: "ANA@example.test" });
    expect(same.statusCode).toBe(200);

    // Another workspace may use the same address.
    expect((await create(other.cookie, { name: "Ana", email: "ana@example.test" })).statusCode).toBe(201);
  });

  it("rejects bad fields", async () => {
    const { cookie } = await signup("c3@example.com");
    const ok = { name: "Dee", email: "dee@example.test" };
    for (const bad of [
      { ...ok, name: "" },
      { ...ok, name: "   " },
      { ...ok, name: "x".repeat(81) },
      { ...ok, email: "not-an-email" },
      { ...ok, email: "a".repeat(250) + "@example.test" },
      { ...ok, extraTime: 30 },
      { ...ok, extraTime: "25" },
      { name: "Dee" },
    ]) {
      expect((await create(cookie, bad)).statusCode).toBe(400);
    }
    const c = (await create(cookie, ok)).json();
    for (const bad of [{ name: "" }, { email: "nope" }, { extraTime: 30 }]) {
      expect((await call("PATCH", `/api/candidates/${c.id}`, cookie, bad)).statusCode).toBe(400);
    }
  });

  it("another workspace's candidate is invisible and untouchable", async () => {
    const mine = await signup("c4@example.com");
    const theirs = await signup("c4b@example.com");
    const c = (await create(theirs.cookie, { name: "Eve", email: "eve@example.test" })).json();

    expect((await call("GET", "/api/candidates", mine.cookie)).json()).toEqual([]);
    for (const res of [
      await call("PATCH", `/api/candidates/${c.id}`, mine.cookie, { name: "Hacked" }),
      await call("DELETE", `/api/candidates/${c.id}`, mine.cookie),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
    const [row] = await t.adminDb.select().from(candidates).where(eq(candidates.id, c.id));
    expect(row).toMatchObject({ name: "Eve", email: "eve@example.test" });
  });

  it("signed-out requests get 401", async () => {
    for (const [method, url] of [
      ["GET", "/api/candidates"],
      ["POST", "/api/candidates"],
      ["PATCH", "/api/candidates/x"],
      ["DELETE", "/api/candidates/x"],
    ] as const) {
      expect((await call(method, url, undefined, method === "POST" ? { name: "Fay", email: "fay@example.test" } : method === "PATCH" ? {} : undefined)).statusCode).toBe(401);
    }
  });

  it("there is no CSV import", async () => {
    const { cookie } = await signup("c-noimport@example.com");
    const rows = [{ line: 2, name: "Gil", email: "gil@example.test", projects: [], extraTime: "" }];
    expect((await call("POST", "/api/candidates/import", cookie, { rows })).statusCode).toBe(404);
  });

  describe("progress and scores", () => {
    const kit = takeKit(() => t);
    let n = 0;
    async function admin() {
      const res = await call("POST", "/api/auth/signup", undefined, {
        companyName: "Acme",
        name: "Ana",
        email: `prog${++n}@example.com`,
        password: TAKE_PASSWORD,
        acceptDpa: true,
      });
      const { workspaceId } = res.json() as { workspaceId: string };
      const cookie = `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
      const [p] = await t.adminDb
        .insert(projects)
        .values({ workspaceId, name: "Support", assessment: supportFile, fileName: "q.json", status: "active" })
        .returning();
      return { workspaceId, cookie, ...(await kit.invite(workspaceId, p!.id)) };
    }
    const invitationOf = async (cookie: string) =>
      ((await call("GET", "/api/candidates", cookie)).json() as { invitations: Record<string, any>[] }[])[0]!
        .invitations[0]!;

    it("the list shows progress, score and attempts", async () => {
      const s = await admin();
      expect(await invitationOf(s.cookie)).toMatchObject({ state: "not_sent", attempts: 0, retakesLeft: 1, score: null });

      const id = (await kit.begin(s.token)).json().attemptId as string;
      expect(await invitationOf(s.cookie)).toMatchObject({ state: "in_progress", attempts: 1, retakesLeft: 0, score: null });

      const [row] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
      const done = t.clock.now;
      await t.adminDb
        .update(attempts)
        .set({
          status: "submitted",
          clock: { ...row!.clock, status: "submitted", submittedAt: done },
          score: { total: 3, max: 4, result: "ok" },
        })
        .where(eq(attempts.id, id));
      expect(await invitationOf(s.cookie)).toMatchObject({
        state: "submitted",
        attempts: 1,
        retakesLeft: 0,
        score: { total: 3, max: 4, result: "ok" },
        submittedAt: done,
      });
      await t.adminDb.update(invitations).set({ attemptsAllowed: 2 }).where(eq(invitations.id, s.invitationId));
      expect(await invitationOf(s.cookie)).toMatchObject({
        state: "not_sent",
        retakesLeft: 1,
        score: { total: 3, max: 4, result: "ok" },
      });
    });

    it("an invitation shows the decision of its latest submitted attempt", async () => {
      const s = await admin();
      const submit = async (id: string, total: number) => {
        const [row] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
        await t.adminDb
          .update(attempts)
          .set({ status: "submitted", clock: { ...row!.clock, status: "submitted", submittedAt: t.clock.now }, score: { total, max: 4, result: "ok" } })
          .where(eq(attempts.id, id));
      };
      const id = (await kit.begin(s.token)).json().attemptId as string;
      await submit(id, 3);
      const [user] = await t.adminDb.select().from(users).where(eq(users.email, `prog${n}@example.com`));
      await t.adminDb
        .insert(reviews)
        .values({ attemptId: id, workspaceId: s.workspaceId, decision: "advance", decidedBy: user!.id, decidedAt: new Date(t.clock.now) });
      expect(await invitationOf(s.cookie)).toMatchObject({ state: "submitted", decision: "advance" });

      // A retake submitted without a decision is the latest submitted attempt now.
      t.clock.now += 1000;
      await t.adminDb.update(invitations).set({ attemptsAllowed: 2 }).where(eq(invitations.id, s.invitationId));
      await submit((await kit.begin(s.token)).json().attemptId as string, 1);
      expect(await invitationOf(s.cookie)).toMatchObject({ state: "submitted", decision: null });
    });

    it("the list submits attempts whose time ran out", async () => {
      const s = await admin();
      const start = t.clock.now;
      const id = (await kit.begin(s.token)).json().attemptId as string;
      t.clock.now = start + 60 * 60_000;
      const view = await invitationOf(s.cookie);
      t.clock.now = start;
      expect(view).toMatchObject({ state: "submitted", attempts: 1 });
      const [row] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
      expect(row!.status).toBe("submitted");
      const g = gradeAttempt(row!.drawn, row!.answers);
      expect(view.score).toEqual({ total: g.total, max: g.max, result: g.result });
      expect(view.submittedAt).toBe(row!.clock.submittedAt);
    });
  });
});
