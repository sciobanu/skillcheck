import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { withPlatform, withWorkspace } from "../src/db/client.js";
import { memberships, platformEvents, users } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import { purgeOldEvents, recordEvent, type ActivityPage, type LastWeek } from "../src/platform/events.js";
import { testApp } from "./helpers/app.js";
import { unlockPlatform } from "./helpers/platform.js";
import { PASSWORD, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };
const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;

const DAY = 24 * 3600 * 1000;
// Thursday 10 December 2026, midday UTC.
const NOW = Date.UTC(2026, 11, 10, 12);

describe("platform activity log", () => {
  let t: T;
  let ops: { cookie: string; userId: string; workspaceId: string };
  let n = 0;

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] });
    t.clock.now = NOW;
    ops = await signup("ops@example.test", "Vettora Ops");
    await unlockPlatform(t, ops.cookie);
  });
  afterAll(() => t.close());

  const kit = takeKit(() => t);
  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function signup(email = `act${++n}@example.test`, companyName = `Activity Co ${++n}`) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name: "Ana Pop", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const out = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, out.userId));
    return out;
  }
  const eventsOf = (workspaceId: string) =>
    t.adminDb.select().from(platformEvents).where(eq(platformEvents.workspaceId, workspaceId));
  async function activity(query = ""): Promise<ActivityPage> {
    const res = await call("GET", `/api/platform/activity${query}`, ops.cookie);
    expect(res.statusCode).toBe(200);
    return res.json() as ActivityPage;
  }

  it("records what members do, naming projects but never candidates", async () => {
    const a = await signup("rita@example.test", "Riverside Clinic");
    const project = (await call("POST", "/api/projects", a.cookie, { name: "Night Nurse" })).json() as { id: string };
    const cand = await call("POST", "/api/candidates", a.cookie, { name: "Zelda Quill", email: "zelda.quill@example.test" });
    expect(cand.statusCode).toBe(201);
    const { id: candidateId } = cand.json() as { id: string };
    await t.adminDb.execute(sql`update projects set status = 'active', assessment = '{}'::jsonb where id = ${project.id}`);
    const inv = await call("POST", `/api/candidates/${candidateId}/invitations`, a.cookie, { projectId: project.id });
    expect(inv.statusCode).toBe(201);

    const rows = await eventsOf(a.workspaceId);
    const kinds = rows.map((r) => r.kind).sort();
    expect(kinds).toEqual(["account.signed_up", "candidate.added", "candidate.invited", "project.created"]);
    expect(rows.find((r) => r.kind === "project.created")!.projectName).toBe("Night Nurse");
    expect(rows.find((r) => r.kind === "candidate.invited")!.projectName).toBe("Night Nurse");
    expect(rows.every((r) => r.userId === a.userId)).toBe(true);
    // Nothing about the candidate is stored.
    expect(JSON.stringify(rows)).not.toMatch(/Zelda|Quill|zelda/i);
  });

  it("names the project of an attempt", async () => {
    const s = await kit.setup();
    const begun = await kit.begin(s.token);
    expect(begun.statusCode).toBe(201);
    const { attemptId } = begun.json() as { attemptId: string };
    await recordEvent(t.db, t.app.log, { kind: "evaluation.decided", at: NOW, workspaceId: s.workspaceId, attemptId, detail: "advance" });
    const row = (await eventsOf(s.workspaceId)).find((r) => r.kind === "evaluation.decided")!;
    expect(row).toMatchObject({ projectName: "Support", detail: "advance" });
  });

  it("records sign-ins and platform actions on the company acted on", async () => {
    const b = await signup("blocked-owner@example.test", "Blockable Ltd");
    expect((await call("POST", "/api/auth/signin", undefined, { email: "blocked-owner@example.test", password: PASSWORD })).statusCode).toBe(200);
    expect((await call("POST", `/api/platform/companies/${b.workspaceId}/block`, ops.cookie)).statusCode).toBe(200);
    const rows = await eventsOf(b.workspaceId);
    expect(rows.find((r) => r.kind === "account.signed_in")!.userId).toBe(b.userId);
    expect(rows.find((r) => r.kind === "platform.blocked")!.userId).toBe(ops.userId);
  });

  it("tells a member leaving apart from being removed", async () => {
    const owner = await signup("leave-owner@example.test", "Leavers Inc");
    const stays = await signup();
    const goes = await signup();
    for (const m of [stays, goes]) {
      await t.adminDb.insert(memberships).values({ workspaceId: owner.workspaceId, userId: m.userId, role: "member" });
    }
    expect((await call("POST", "/api/workspaces/current", goes.cookie, { workspaceId: owner.workspaceId })).statusCode).toBe(200);
    expect((await call("DELETE", `/api/members/${goes.userId}`, goes.cookie)).statusCode).toBe(204);
    expect((await call("DELETE", `/api/members/${stays.userId}`, owner.cookie)).statusCode).toBe(204);
    const rows = (await eventsOf(owner.workspaceId)).filter((r) => r.kind.startsWith("member."));
    expect(rows.map((r) => [r.kind, r.userId]).sort()).toEqual(
      [["member.left", goes.userId], ["member.removed", owner.userId]].sort(),
    );
  });

  it("a failure to record never fails the request", async () => {
    const error = vi.fn();
    const broken = { insert: () => { throw new Error("db down"); } } as unknown as typeof t.db;
    await expect(
      recordEvent(broken, { error } as unknown as typeof t.app.log, { kind: "account.signed_in", at: NOW }),
    ).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
  });

  it("lists events newest first with the person and company, in pages", async () => {
    const page = await activity();
    expect(page.page).toBe(1);
    expect(page.pageSize).toBe(20);
    expect(page.total).toBeGreaterThanOrEqual(page.rows.length);
    const ats = page.rows.map((r) => r.at);
    expect(ats).toEqual([...ats].sort((x, y) => y - x));
    const blocked = page.rows.find((r) => r.kind === "platform.blocked")!;
    expect(blocked).toMatchObject({ userEmail: "ops@example.test", userName: "Ana Pop", companyName: "Blockable Ltd" });
    const second = await activity("?page=2");
    expect(second.rows.map((r) => r.id)).not.toContain(page.rows[0]!.id);
  });

  it("filters by type and by person, email or company", async () => {
    const projectsOnly = await activity("?type=project");
    expect(projectsOnly.rows.length).toBeGreaterThan(0);
    expect(projectsOnly.rows.every((r) => r.kind.startsWith("project."))).toBe(true);
    const clinic = await activity("?q=riverside");
    expect(clinic.rows.length).toBe(4);
    expect(clinic.rows.every((r) => r.companyName === "Riverside Clinic")).toBe(true);
    const byEmail = await activity("?q=RITA%40example");
    expect(byEmail.total).toBe(4);
    // LIKE wildcards are matched literally.
    expect((await activity("?q=%25")).total).toBe(0);
    expect((await call("GET", "/api/platform/activity?type=billing", ops.cookie)).statusCode).toBe(400);
  });

  it("is for the platform admin only, at the database too", async () => {
    const m = await signup();
    expect((await call("GET", "/api/platform/activity", m.cookie)).statusCode).toBe(403);
    expect((await call("GET", "/api/platform/last-week", m.cookie)).statusCode).toBe(403);
    expect((await call("GET", "/api/platform/activity")).statusCode).toBe(401);
    const seen = await withWorkspace(t.db, m.workspaceId, (tx) => tx.select().from(platformEvents));
    expect(seen).toEqual([]);
  });

  it("counts new organizations, projects and candidates per day over the last 7 days and the 7 before", async () => {
    await t.adminDb.delete(platformEvents);
    const at = (daysAgo: number) => new Date(NOW - daysAgo * DAY);
    await t.adminDb.insert(platformEvents).values([
      { at: at(0), kind: "account.signed_up" },
      { at: at(0), kind: "account.signed_up" },
      { at: at(6), kind: "project.created" },
      { at: at(3), kind: "candidate.added" },
      { at: at(3), kind: "candidate.added" },
      { at: at(3), kind: "account.signed_in" },
      { at: at(7), kind: "project.created" },
      { at: at(13), kind: "account.signed_up" },
      { at: at(14), kind: "account.signed_up" },
    ]);
    const res = await call("GET", "/api/platform/last-week", ops.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      days: ["2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10"],
      organizations: [0, 0, 0, 0, 0, 0, 2],
      projects: [1, 0, 0, 0, 0, 0, 0],
      candidates: [0, 0, 0, 2, 0, 0, 0],
      previous: { organizations: 1, projects: 1, candidates: 0 },
    } satisfies LastWeek);
  });

  it("the sweep deletes events older than 3 months", async () => {
    await t.adminDb.delete(platformEvents);
    await t.adminDb.insert(platformEvents).values([
      { at: new Date(Date.UTC(2026, 8, 9)), kind: "account.signed_in" },
      { at: new Date(Date.UTC(2026, 8, 11)), kind: "account.signed_in" },
    ]);
    const report = await runSweep({ db: t.db, mailer: t.mailer, now: () => NOW, log: t.app.log, appUrl: "http://x", secret: "s" } as never);
    expect(report.eventsPurged).toBe(1);
    expect(await withPlatform(t.db, (tx) => purgeOldEvents(tx, NOW))).toBe(0);
    expect(await t.adminDb.select().from(platformEvents)).toHaveLength(1);
  });
});
