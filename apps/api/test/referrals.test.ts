import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Dashboard } from "../src/dashboard/service.js";
import { withWorkspace } from "../src/db/client.js";
import { projects, referrals, reviews, sessions, users, workspaces } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import type { ReferralOverview } from "../src/referrals/service.js";
import { countStart, getUsage } from "../src/usage/service.js";
import { deleteWorkspace } from "../src/workspaces/service.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };
const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;

const NOW = Date.UTC(2026, 11, 10, 12);
const DAY = 86_400_000;
const MINUTE = 60_000;
const log = { info: () => {}, error: () => {} };

describe("referrals and credits", () => {
  let t: T;
  let n = 0;
  beforeAll(async () => {
    t = await testApp();
    t.clock.now = NOW;
  });
  afterAll(() => t.close());

  const { invite, begin } = takeKit(() => t);
  const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function signup(companyName: string, ref?: string, email = `owner${++n}@example.test`) {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName,
      name: `Owner ${n}`,
      email,
      password: PASSWORD,
      acceptDpa: true,
      ...(ref && { ref }),
    });
    expect(res.statusCode).toBe(201);
    const { userId, workspaceId } = res.json() as { userId: string; workspaceId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(NOW) }).where(eq(users.id, userId));
    return { cookie: cookieOf(res), userId, workspaceId };
  }
  const overview = async (cookie: string) => (await call("GET", "/api/referrals", cookie)).json() as ReferralOverview;
  const sweep = () => runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
  /** A referrer that qualifies for its share: 15 days old and has assessed a candidate. */
  const qualify = (workspaceId: string) =>
    t.adminDb
      .update(workspaces)
      .set({ createdAt: new Date(NOW - 15 * DAY), firstAssessedAt: new Date(NOW - DAY) })
      .where(eq(workspaces.id, workspaceId));
  const creditsOf = async (workspaceId: string) =>
    (await t.adminDb.select({ c: workspaces.credits }).from(workspaces).where(eq(workspaces.id, workspaceId)))[0]!.c;

  /** An active project with one invited candidate who starts and submits. */
  async function assess(workspaceId: string) {
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name: "Support", assessment: supportFile, fileName: "q.json", status: "active" })
      .returning();
    const { token } = await invite(workspaceId, p!.id);
    expect((await begin(token)).statusCode).toBe(201);
    await t.app.inject({ method: "POST", url: `/api/take/${token}/next`, payload: { sectionIndex: 0 } });
    const done = await t.app.inject({ method: "POST", url: `/api/take/${token}/submit`, payload: { sectionIndex: 1 } });
    expect(done.json()).toMatchObject({ status: "submitted" });
    return p!.id;
  }

  it("a referral link names its company and records the sign-up", async () => {
    const north = await signup("Northwind Hiring");
    const { code } = await overview(north.cookie);
    expect(code).toMatch(/^[0-9a-f]{10}$/);
    expect((await call("GET", `/api/referrals/code/${code}`)).json()).toEqual({ companyName: "Northwind Hiring" });
    expect((await call("GET", "/api/referrals/code/0000000000")).statusCode).toBe(404);
    expect((await call("GET", "/api/referrals/code/not-a-code")).statusCode).toBe(400);

    const linden = await signup("Linden Dental", code);
    const o = await overview(north.cookie);
    expect(o).toMatchObject({ credits: 0, earned: 0, joined: 1, invited: 1, limit: 100, perReferral: 10 });
    expect(o.rows).toEqual([{ id: expect.any(String), name: "Linden Dental", status: "signed_up", at: NOW, credits: 0 }]);
    expect((await overview(linden.cookie)).joinedThrough).toEqual({ rewarded: false });
    // An unknown code doesn't stop the sign-up.
    await signup("Nobody Co", "ffffffffff");
  });

  it("the first submission pays both companies once", async () => {
    const north = await signup("Copperleaf Hotels");
    await qualify(north.workspaceId);
    const joined = await signup("Sandstone Clinics", (await overview(north.cookie)).code);
    await assess(joined.workspaceId);
    expect(await creditsOf(joined.workspaceId)).toBe(10);
    expect(await creditsOf(north.workspaceId)).toBe(10);
    const o = await overview(north.cookie);
    expect(o).toMatchObject({ credits: 10, earned: 10 });
    expect(o.rows[0]).toMatchObject({ name: "Sandstone Clinics", status: "earned", credits: 10 });
    expect((await overview(joined.cookie)).joinedThrough).toEqual({ rewarded: true });

    await assess(joined.workspaceId);
    expect(await creditsOf(joined.workspaceId)).toBe(10);
    expect(await creditsOf(north.workspaceId)).toBe(10);
  });

  it("a company earns at most 100 credits by inviting; the invited one always gets 10", async () => {
    const big = await signup("Big Referrer");
    await qualify(big.workspaceId);
    await t.adminDb.insert(referrals).values(
      // Ten paid referrals: 95 credits so far.
      Array.from({ length: 10 }, (_, i) => ({
        referrerWorkspaceId: big.workspaceId,
        companyName: `Old ${i}`,
        signedUpAt: new Date(NOW),
        rewardedAt: new Date(NOW),
        referrerPaidAt: new Date(NOW),
        referrerCredits: i === 9 ? 5 : 10,
      })),
    );
    const { code } = await overview(big.cookie);
    const a = await signup("Joiner A", code);
    await assess(a.workspaceId);
    expect(await creditsOf(big.workspaceId)).toBe(5);
    const b = await signup("Joiner B", code);
    await assess(b.workspaceId);
    expect(await creditsOf(big.workspaceId)).toBe(5);
    expect(await creditsOf(b.workspaceId)).toBe(10);
    expect((await overview(big.cookie)).earned).toBe(100);
  });

  it("a new referrer that hasn't assessed anyone is paid later, once it qualifies", async () => {
    const fresh = await signup("Fresh Referrer");
    const joined = await signup("Quick Joiner", (await overview(fresh.cookie)).code);
    await assess(joined.workspaceId);
    expect(await creditsOf(joined.workspaceId)).toBe(10);
    expect(await creditsOf(fresh.workspaceId)).toBe(0);
    expect((await overview(fresh.cookie)).rows[0]).toMatchObject({ status: "signed_up", credits: 0 });
    await sweep();
    expect(await creditsOf(fresh.workspaceId)).toBe(0);
    await qualify(fresh.workspaceId);
    await sweep();
    await sweep();
    expect(await creditsOf(fresh.workspaceId)).toBe(10);
    expect((await overview(fresh.cookie)).rows[0]).toMatchObject({ status: "earned", credits: 10 });
  });

  it("an emailed invitation's address is not kept once the company signs up", async () => {
    const a = await signup("Address Keeper");
    expect((await call("POST", "/api/referrals", a.cookie, { email: "joiner@address.example" })).statusCode).toBe(201);
    await signup("Address Joiner", (await overview(a.cookie)).code, "joiner@address.example");
    const [row] = await t.adminDb.select().from(referrals).where(eq(referrals.referrerWorkspaceId, a.workspaceId));
    expect(row).toMatchObject({ email: null, companyName: "Address Joiner" });
  });

  it("a start past the monthly cap uses a credit; the month is reached only when both run out", async () => {
    const w = await signup("Credit User");
    await t.adminDb.update(workspaces).set({ monthlyCap: 1, credits: 1 }).where(eq(workspaces.id, w.workspaceId));
    const start = () => withWorkspace(t.db, w.workspaceId, (tx) => countStart(tx, w.workspaceId, NOW));
    const usage = () => withWorkspace(t.db, w.workspaceId, (tx) => getUsage(tx, w.workspaceId, NOW));
    expect(await start()).toEqual({ counted: true, justReached: false });
    expect(await usage()).toMatchObject({ started: 1, cap: 1, credits: 1, creditsUsed: 0, reached: false });
    expect(await start()).toEqual({ counted: true, justReached: true });
    expect(await usage()).toMatchObject({ started: 1, credits: 0, creditsUsed: 1, reached: true });
    expect(await start()).toEqual({ counted: false, justReached: false });
  });

  it("emails an invitation in the member's name; refuses repeats, members and more than 20 a month", async () => {
    const w = await signup("Willow Creek", undefined, "maya@willow.example");
    const before = t.mailer.sent.length;
    expect((await call("POST", "/api/referrals", w.cookie, { email: "Friend@Bakery.example" })).statusCode).toBe(201);
    const mail = t.mailer.sent[before]!;
    expect(mail.to).toBe("friend@bakery.example");
    expect(mail.subject).toBe(`Owner ${n} invited you to try Vettora`);
    const { code } = await overview(w.cookie);
    expect(mail.text).toContain(`http://localhost:5173/signup?ref=${code}`);
    expect(mail.text).toContain("you both get 10 extra candidates");

    const again = await call("POST", "/api/referrals", w.cookie, { email: "friend@bakery.example" });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "You've already invited friend@bakery.example." });
    const self = await call("POST", "/api/referrals", w.cookie, { email: "maya@willow.example" });
    expect(self.json()).toEqual({ error: "maya@willow.example is already a member of Willow Creek." });

    let o = await overview(w.cookie);
    expect(o.rows[0]).toMatchObject({ name: "friend@bakery.example", status: "invited" });
    expect(o.emailsLeft).toBe(19);
    for (let i = 0; i < 19; i++) {
      t.clock.now += MINUTE;
      expect((await call("POST", "/api/referrals", w.cookie, { email: `p${i}@many.example` })).statusCode).toBe(201);
    }
    t.clock.now += MINUTE;
    const over = await call("POST", "/api/referrals", w.cookie, { email: "one-more@many.example" });
    expect(over.statusCode).toBe(429);
    t.clock.now = NOW;

    // Signing up with the invited address turns that row into the sign-up, without a second row.
    await signup("Bakery Co", code, "friend@bakery.example");
    o = await overview(w.cookie);
    expect(o.invited).toBe(20);
    expect(o.rows.find((r) => r.name === "Bakery Co")).toMatchObject({ status: "signed_up" });
    expect(o.rows.some((r) => r.name === "friend@bakery.example")).toBe(false);
  });

  it("referral emails need a confirmed address and wait a minute between sends", async () => {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Fresh Co",
      name: "Fresh Owner",
      email: "fresh@fresh.example",
      password: PASSWORD,
      acceptDpa: true,
    });
    const fresh = cookieOf(res);
    await t.adminDb.update(users).set({ emailVerifiedAt: null }).where(eq(users.email, "fresh@fresh.example"));
    const unverified = await call("POST", "/api/referrals", fresh, { email: "target@victim.example" });
    expect(unverified.statusCode).toBe(403);
    expect(unverified.json()).toEqual({ error: "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one." });

    const w = await signup("Minute Co");
    const before = t.mailer.sent.length;
    expect((await call("POST", "/api/referrals", w.cookie, { email: "first@minute.example" })).statusCode).toBe(201);
    t.clock.now += MINUTE - 1000;
    const soon = await call("POST", "/api/referrals", w.cookie, { email: "second@minute.example" });
    expect(soon.statusCode).toBe(429);
    expect(soon.json()).toEqual({ error: "You can send one invitation a minute. Try again in a moment." });
    t.clock.now += 1000;
    expect((await call("POST", "/api/referrals", w.cookie, { email: "second@minute.example" })).statusCode).toBe(201);
    t.clock.now = NOW;
    // Only the two allowed emails went out, and none to the unverified company's target.
    expect(t.mailer.sent.slice(before).map((m) => m.to)).toEqual(["first@minute.example", "second@minute.example"]);
    expect(t.mailer.sent.some((m) => m.to === "target@victim.example")).toBe(false);
  });

  it("an address gets one referral email in 30 days, and all companies together send at most 200 a day", async () => {
    const a = await signup("First Inviter");
    const b = await signup("Second Inviter");
    expect((await call("POST", "/api/referrals", a.cookie, { email: "popular@target.example" })).statusCode).toBe(201);
    const mails = t.mailer.sent.length;
    const twice = await call("POST", "/api/referrals", b.cookie, { email: "Popular@target.example" });
    // The same answer as a sent invitation, so the member can't tell someone else invited the address; no email.
    expect(twice.statusCode).toBe(201);
    expect(t.mailer.sent.length).toBe(mails);
    // 31 days later (moved in the data: sessions last 30 days).
    await t.adminDb.update(referrals).set({ sentAt: new Date(NOW - 31 * DAY) }).where(eq(referrals.email, "popular@target.example"));
    t.clock.now = NOW + MINUTE;
    try {
      const c = await signup("Third Inviter");
      expect((await call("POST", "/api/referrals", c.cookie, { email: "popular@target.example" })).statusCode).toBe(201);

      // Fill the platform's daily budget.
      const filler = await signup("Filler Co");
      const sent = (await t.adminDb.select().from(referrals)).filter((r) => r.sentAt !== null && r.sentAt.getTime() >= t.clock.now - DAY).length;
      await t.adminDb.insert(referrals).values(
        Array.from({ length: 200 - sent }, (_, i) => ({ referrerWorkspaceId: filler.workspaceId, email: `bulk${i}@bulk.example`, sentAt: new Date(t.clock.now - 1000) })),
      );
      const paused = await call("POST", "/api/referrals", a.cookie, { email: "late@target.example" });
      expect(paused.statusCode).toBe(429);
      expect(paused.json()).toEqual({ error: "Invitations by email are paused for today. Share your link instead." });
      await t.adminDb.delete(referrals).where(eq(referrals.referrerWorkspaceId, filler.workspaceId));
    } finally {
      t.clock.now = NOW;
    }
  });

  it("an invitation that couldn't be emailed is not kept", async () => {
    const w = await signup("Flaky Mail Co");
    const send = t.mailer.send;
    t.mailer.send = async () => {
      throw new Error("smtp down");
    };
    try {
      const res = await call("POST", "/api/referrals", w.cookie, { email: "lost@example.test" });
      expect(res.statusCode).toBe(502);
    } finally {
      t.mailer.send = send;
    }
    expect((await overview(w.cookie)).invited).toBe(0);
  });

  it("the sweep pays a missed reward and deletes unanswered invitations after 3 months", async () => {
    const r = await signup("Sweep Referrer");
    await qualify(r.workspaceId);
    const joined = await signup("Sweep Joiner", (await overview(r.cookie)).code);
    // A reward missed at submission: assessed, but not paid.
    await t.adminDb.update(workspaces).set({ firstAssessedAt: new Date(NOW) }).where(eq(workspaces.id, joined.workspaceId));
    await t.adminDb.insert(referrals).values({ referrerWorkspaceId: r.workspaceId, email: "old@example.test", sentAt: new Date(NOW) });
    t.clock.now = NOW + 100 * DAY;
    // The sweep deletes expired sessions; these tests keep theirs.
    await t.adminDb.update(sessions).set({ expiresAt: new Date(NOW + 200 * DAY) });
    try {
      const report = await runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
      expect(report.referralsRewarded).toBe(1);
      expect(report.referralInvitesPurged).toBeGreaterThanOrEqual(1);
    } finally {
      t.clock.now = NOW;
    }
    expect(await creditsOf(joined.workspaceId)).toBe(10);
    expect(await creditsOf(r.workspaceId)).toBe(10);
    expect((await overview(r.cookie)).rows.map((x) => x.name)).toEqual(["Sweep Joiner"]);
  });

  it("deleting a company deletes its unanswered invitations and the addresses on the rest", async () => {
    const r = await signup("Leaving Co");
    expect((await call("POST", "/api/referrals", r.cookie, { email: "pending@example.test" })).statusCode).toBe(201);
    t.clock.now += MINUTE;
    expect((await call("POST", "/api/referrals", r.cookie, { email: "joiner@example.test" })).statusCode).toBe(201);
    t.clock.now = NOW;
    await signup("Joined Co", (await overview(r.cookie)).code, "joiner@example.test");
    await deleteWorkspace(t.db, { id: r.userId }, r.workspaceId, "Leaving Co", NOW);
    const rows = await t.adminDb.select().from(referrals).where(eq(referrals.referrerWorkspaceId, r.workspaceId));
    expect(rows.map((x) => [x.companyName, x.email])).toEqual([["Joined Co", null]]);
  });

  it("the dashboard sums up the company's work", async () => {
    const w = await signup("Dash Co");
    const projectId = await assess(w.workspaceId);
    await t.adminDb.insert(projects).values({ workspaceId: w.workspaceId, name: "Next role", status: "ready" });
    const d = (await call("GET", "/api/dashboard", w.cookie)).json() as Dashboard;
    expect(d.projects).toEqual({ active: 1, ready: 1, draft: 0, activatedThisMonth: 1 });
    expect(d.inProgress).toEqual({ count: 0, startedToday: 1 });
    expect(d.submittedToday).toBe(1);
    expect(d.waiting.count).toBe(1);
    expect(d.waiting.oldestAt).toBe(NOW);
    expect(d.waiting.items[0]).toMatchObject({ candidateName: "Bea Lane", projectName: "Support", submittedAt: NOW });
    expect(d.week.days).toHaveLength(7);
    expect(d.week.days[6]).toBe("2026-12-10");
    expect(d.week.submitted[6]).toBe(1);
    expect(d.funnel).toEqual({ invited: 0, started: 0, submitted: 0, decided: 0 });
    expect(d.activeProjects.map((p) => [p.name, p.status, p.started, p.submitted])).toEqual([
      ["Support", "active", 1, 1],
      ["Next role", "ready", 0, 0],
    ]);
    expect(d.score.thisMonth).toBe(d.waiting.items[0]!.percent);
    expect(d.usage).toMatchObject({ started: 1, credits: 0 });

    // A decision moves it out of the waiting list and into the team's recent decisions.
    const attemptId = d.waiting.items[0]!.attemptId;
    await t.adminDb
      .insert(reviews)
      .values({ attemptId, workspaceId: w.workspaceId, decision: "advance", decidedBy: w.userId, decidedAt: new Date(NOW) });
    const after = (await call("GET", "/api/dashboard", w.cookie)).json() as Dashboard;
    expect(after.waiting.count).toBe(0);
    expect(after.decisions).toEqual([
      { attemptId, by: `Owner ${n}`, candidateName: "Bea Lane", projectName: "Support", decision: "advance", at: NOW },
    ]);
    expect((await call("GET", "/api/dashboard")).statusCode).toBe(401);
    void projectId;
  });
});
