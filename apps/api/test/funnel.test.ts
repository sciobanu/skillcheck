import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { memberships, users, workspaceActivity, workspaces } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import type { FunnelCohort } from "../src/platform/funnel.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";
import { PASSWORD, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// Wednesday 8 January 2031, so the cohorts below are within the 26 weeks shown and workspaces made through sign-up
// (created at the database's real time) are not.
const NOW = Date.UTC(2031, 0, 8, 12);
const at = (iso: string) => new Date(iso);

describe("funnel", () => {
  let t: T;
  let ops: { cookie: string };
  let n = 0;

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] });
    t.clock.now = NOW;
    ops = await signup("ops@example.test");
    await unlockPlatform(t, ops.cookie);
  });
  afterAll(() => t.close());

  const { setup, invite, begin } = takeKit(() => t);
  const call = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function signup(email = `funnel${++n}@example.test`, verified = true) {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: `Funnel Co ${++n}`,
      name: "Ana",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    const out = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    if (verified) await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, out.userId));
    return out;
  }
  const workspace = async (id: string) => (await t.adminDb.select().from(workspaces).where(eq(workspaces.id, id)))[0]!;
  const milestones = async (id: string) => {
    const w = await workspace(id);
    return {
      firstAssessment: w.firstAssessmentAt?.getTime() ?? null,
      firstInvite: w.firstInviteAt?.getTime() ?? null,
      firstAssessed: w.firstAssessedAt?.getTime() ?? null,
    };
  };

  /** A company inserted directly, so its sign-up time can be set. */
  async function company(
    createdAt: string,
    o: {
      verified?: boolean;
      status?: "active" | "deleted";
      firstAssessmentAt?: Date;
      firstInviteAt?: Date;
      firstAssessedAt?: Date;
      activeDays?: string[];
    } = {},
  ) {
    const [w] = await t.adminDb
      .insert(workspaces)
      .values({
        name: `Cohort Co ${++n}`,
        createdAt: at(createdAt),
        status: o.status ?? "active",
        deletedAt: o.status === "deleted" ? at(createdAt) : null,
        firstAssessmentAt: o.firstAssessmentAt ?? null,
        firstInviteAt: o.firstInviteAt ?? null,
        firstAssessedAt: o.firstAssessedAt ?? null,
      })
      .returning();
    // A deleted company has no members left.
    if (o.status !== "deleted") {
      const [u] = await t.adminDb
        .insert(users)
        .values({
          name: "Owner",
          email: `cohort${++n}@example.test`,
          passwordHash: "x",
          emailVerifiedAt: o.verified ? at(createdAt) : null,
        })
        .returning();
      await t.adminDb.insert(memberships).values({ workspaceId: w!.id, userId: u!.id, isOwner: true });
    }
    for (const day of o.activeDays ?? []) await t.adminDb.insert(workspaceActivity).values({ workspaceId: w!.id, day });
    return w!.id;
  }
  async function funnel(): Promise<FunnelCohort[]> {
    const res = await call("GET", "/api/platform/funnel", ops.cookie);
    expect(res.statusCode).toBe(200);
    return res.json() as FunnelCohort[];
  }
  const cohort = async (week: string) => (await funnel()).find((c) => c.week === week)!;

  it("milestones are set once, on first use", async () => {
    t.clock.now = NOW;
    const s = await signup();
    expect(await milestones(s.workspaceId)).toEqual({ firstAssessment: null, firstInvite: null, firstAssessed: null });

    // An empty project is not an assessment.
    const empty = (await call("POST", "/api/projects", s.cookie, { name: "Empty" })).json() as { id: string };
    expect((await milestones(s.workspaceId)).firstAssessment).toBeNull();

    const t1 = NOW + MIN;
    t.clock.now = t1;
    expect((await call("POST", "/api/projects/from-template", s.cookie, { templateId: "customer-support" })).statusCode).toBe(201);
    expect((await milestones(s.workspaceId)).firstAssessment).toBe(t1);
    t.clock.now = t1 + MIN;
    const upload = await call("PUT", `/api/projects/${empty.id}/assessment`, s.cookie, { fileName: "q.json", assessment: supportFile });
    expect(upload.statusCode).toBe(200);
    expect((await milestones(s.workspaceId)).firstAssessment).toBe(t1);

    // Uploading as the first use also counts.
    const u = await signup();
    const p = (await call("POST", "/api/projects", u.cookie, { name: "Backend" })).json() as { id: string };
    await call("PUT", `/api/projects/${p.id}/assessment`, u.cookie, { fileName: "q.json", assessment: supportFile });
    expect((await milestones(u.workspaceId)).firstAssessment).toBe(t1 + MIN);

    // An invitation counts once its email has gone out.
    expect((await call("POST", `/api/projects/${empty.id}/status`, s.cookie, { action: "activate" })).statusCode).toBe(200);
    const t2 = t1 + 2 * MIN;
    t.clock.now = t2;
    for (const name of ["Bea Lane", "Cal Moss"]) {
      const c = (await call("POST", "/api/candidates", s.cookie, { name, email: `${name.split(" ")[0]!.toLowerCase()}${++n}@example.test` })).json() as {
        id: string;
      };
      expect((await call("POST", `/api/candidates/${c.id}/invitations`, s.cookie, { projectId: empty.id })).statusCode).toBe(201);
      t.clock.now += MIN;
    }
    expect((await milestones(s.workspaceId)).firstInvite).toBe(t2);
  });

  it("a submission by Submit and one by time both mark the first candidate assessed, once", async () => {
    // By Submit.
    t.clock.now = NOW;
    const a = await setup();
    await begin(a.token);
    expect((await call("POST", `/api/take/${a.token}/next`, undefined, { sectionIndex: 0 })).statusCode).toBe(200);
    t.clock.now = NOW + MIN;
    expect((await call("POST", `/api/take/${a.token}/submit`, undefined, { sectionIndex: 1 })).statusCode).toBe(200);
    expect((await milestones(a.workspaceId)).firstAssessed).toBe(NOW + MIN);
    const second = await invite(a.workspaceId, a.projectId);
    await begin(second.token);
    await call("POST", `/api/take/${second.token}/next`, undefined, { sectionIndex: 0 });
    t.clock.now = NOW + 2 * MIN;
    await call("POST", `/api/take/${second.token}/submit`, undefined, { sectionIndex: 1 });
    expect((await milestones(a.workspaceId)).firstAssessed).toBe(NOW + MIN);

    // By time, closed by the hourly sweep: the time of the submission, not of the sweep.
    t.clock.now = NOW;
    const b = await setup();
    await begin(b.token);
    t.clock.now = NOW + 30 * MIN;
    const log = { info: () => {}, error: () => {} };
    await runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
    expect((await milestones(b.workspaceId)).firstAssessed).toBe(NOW + 6 * MIN);
  });

  it("member requests record one activity row per day", async () => {
    t.clock.now = NOW;
    const s = await signup();
    const days = async () =>
      (await t.adminDb.select().from(workspaceActivity).where(eq(workspaceActivity.workspaceId, s.workspaceId)))
        .map((r) => r.day)
        .sort();
    expect(await days()).toEqual([]);
    expect((await call("GET", "/api/projects", s.cookie)).statusCode).toBe(200);
    t.clock.now = NOW + 11 * 3600 * 1000; // 23:00 UTC, the same day
    expect((await call("GET", "/api/projects", s.cookie)).statusCode).toBe(200);
    expect(await days()).toEqual(["2031-01-08"]);
    t.clock.now = NOW + DAY;
    expect((await call("GET", "/api/projects", s.cookie)).statusCode).toBe(200);
    expect(await days()).toEqual(["2031-01-08", "2031-01-09"]);
    // A request that fails the membership check records nothing.
    t.clock.now = NOW + 2 * DAY;
    expect((await call("GET", "/api/projects")).statusCode).toBe(401);
    expect(await days()).toEqual(["2031-01-08", "2031-01-09"]);
  });

  it("cohorts count sign-ups, verified, milestones and deleted by sign-up week", async () => {
    t.clock.now = NOW;
    const m = at("2030-11-20T00:00:00Z");
    await company("2030-11-04T10:00:00Z", { verified: true, firstAssessmentAt: m, firstInviteAt: m, firstAssessedAt: m });
    await company("2030-11-06T08:00:00Z", { firstAssessmentAt: m });
    // Signed up late on Sunday, and deleted since.
    await company("2030-11-10T23:30:00Z", { verified: true, status: "deleted", firstAssessmentAt: m });
    await company("2030-11-11T00:00:00Z", { verified: true });

    const list = await funnel();
    expect(list).toHaveLength(26);
    expect(list[0]!.week).toBe("2031-01-06");
    expect(list[25]!.week).toBe("2030-07-15");
    const weeks = list.map((c) => c.week);
    expect(weeks).toEqual([...weeks].sort().reverse());
    expect(list.find((c) => c.week === "2030-11-04")).toEqual({
      week: "2030-11-04",
      signups: 3,
      // The deleted company has no owner left to check.
      verified: 1,
      firstAssessment: 3,
      firstInvite: 1,
      firstAssessed: 1,
      activeWeek4: 0,
      activeWeek8: 0,
      deleted: 1,
    });
    expect(list.find((c) => c.week === "2030-11-11")).toMatchObject({ signups: 1, verified: 1, firstAssessment: 0, deleted: 0 });
    // Empty weeks are listed.
    expect(list.find((c) => c.week === "2030-10-28")).toMatchObject({ signups: 0, verified: 0, deleted: 0 });
  });

  it("a deleted workspace still counts in its cohort's sign-ups and deleted", async () => {
    t.clock.now = NOW;
    const s = await signup();
    await t.adminDb.update(workspaces).set({ createdAt: at("2030-08-06T09:00:00Z") }).where(eq(workspaces.id, s.workspaceId));
    const name = (await workspace(s.workspaceId)).name;
    expect((await call("DELETE", "/api/workspaces/current", s.cookie, { confirmName: name, password: PASSWORD })).statusCode).toBe(204);
    expect(await cohort("2030-08-05")).toMatchObject({ signups: 1, deleted: 1 });
  });

  it("active in week 4 counts activity in days 21–27 only", async () => {
    t.clock.now = NOW;
    // Signed up on Tuesday 1 October 2030, 15:00 UTC: day 21 is 22 October, day 27 is 28 October.
    await company("2030-10-01T15:00:00Z", { activeDays: ["2030-10-21", "2030-10-29", "2030-11-26"] });
    await company("2030-10-01T15:00:00Z", { activeDays: ["2030-10-22"] });
    await company("2030-10-01T15:00:00Z", { activeDays: ["2030-10-28", "2030-11-19", "2030-11-25"] });
    expect(await cohort("2030-09-30")).toMatchObject({ signups: 3, activeWeek4: 2, activeWeek8: 1 });
  });

  it("cohorts too young for week 4 or 8 show null", async () => {
    t.clock.now = NOW;
    // 36 days old.
    await company("2030-12-03T10:00:00Z", { activeDays: ["2030-12-25"] });
    // 30 and 27 days old: the youngest decides.
    await company("2030-12-09T10:00:00Z");
    await company("2030-12-12T10:00:00Z");
    // 7 days old.
    await company("2031-01-01T10:00:00Z");
    const list = await funnel();
    const of = (week: string) => list.find((c) => c.week === week)!;
    expect(of("2030-12-02")).toMatchObject({ signups: 1, activeWeek4: 1, activeWeek8: null });
    expect(of("2030-12-09")).toMatchObject({ signups: 2, activeWeek4: null, activeWeek8: null });
    expect(of("2030-12-30")).toMatchObject({ signups: 1, activeWeek4: null, activeWeek8: null });
    // The current week, empty or not, is too young.
    expect(of("2031-01-06")).toMatchObject({ activeWeek4: null, activeWeek8: null });
  });

  it("the funnel needs a platform admin", async () => {
    expect((await call("GET", "/api/platform/funnel")).statusCode).toBe(401);
    const s = await signup();
    const res = await call("GET", "/api/platform/funnel", s.cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Not allowed." });
  });
});
