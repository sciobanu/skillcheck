import { readFileSync } from "node:fs";
import type { AssessmentFile } from "@skillcheck/engine";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";
import { signLink } from "../src/candidates/links.js";
import { attempts, candidates, invitations, projects, usage, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;

const file = JSON.parse(
  readFileSync(new URL("../../../packages/engine/test/fixtures/valid/support.json", import.meta.url), "utf8"),
) as AssessmentFile;
const PASSWORD = "correct horse battery";
const SECRET = "test-secret-test-secret-test-secret-00";
const UNAVAILABLE = "This assessment isn't available right now. The hiring team has been told.";

describe("take view and begin", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  let n = 0;
  /** A candidate invited to a project; returns the signed link token. */
  async function invite(workspaceId: string, projectId: string, extraTime = 0) {
    const [c] = await t.adminDb
      .insert(candidates)
      .values({ workspaceId, name: "Bea Lane", email: `bea${++n}@example.test`, extraTime })
      .returning();
    const [i] = await t.adminDb
      .insert(invitations)
      .values({ workspaceId, projectId, candidateId: c!.id, expiresAt: new Date(t.clock.now + 14 * 86400000) })
      .returning();
    return { invitationId: i!.id, token: signLink(SECRET, workspaceId, i!.id) };
  }
  async function setup(extraTime = 0, cap?: number) {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme Hiring", name: "Ana", email: `begin${++n}@example.com`, password: PASSWORD },
    });
    const { workspaceId, userId } = res.json() as { workspaceId: string; userId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
    if (cap !== undefined) {
      await t.adminDb.update(workspaces).set({ monthlyCap: cap }).where(eq(workspaces.id, workspaceId));
    }
    const [project] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name: "Support", welcome: "Welcome aboard.", assessment: file, fileName: "q.json" })
      .returning();
    return { workspaceId, projectId: project!.id, ...(await invite(workspaceId, project!.id, extraTime)) };
  }
  const take = (token: string) => t.app.inject({ method: "GET", url: `/api/take/${token}` });
  const begin = (token: string, body: object = { fields: ["Bea Lane", "9 Dec"], consent: true }) =>
    t.app.inject({ method: "POST", url: `/api/take/${token}/begin`, payload: body });
  const startedOf = async (workspaceId: string) =>
    (await t.adminDb.select().from(usage).where(eq(usage.workspaceId, workspaceId)))[0]?.started ?? 0;
  const attemptsOf = (workspaceId: string) =>
    t.adminDb.select().from(attempts).where(eq(attempts.workspaceId, workspaceId));

  it("the take view shows the intro without answer keys", async () => {
    const s = await setup(50);
    const res = await take(s.token);
    expect(res.statusCode).toBe(200);
    const v = res.json();
    expect(v).toMatchObject({
      state: "available",
      welcome: "Welcome aboard.",
      privacyNotice: DEFAULT_PRIVACY_NOTICE,
      timeFactor: 1.5,
      submittedAt: null,
      autoSubmitted: false,
      intro: { title: file.title, totalTimeMinutes: 6 },
    });
    expect(v.intro.candidateFields).toHaveLength(2);
    for (const word of ["correctAnswers", "points", "answerExplanation", "hrOnly"]) {
      expect(res.body).not.toContain(word);
    }
    await t.adminDb.update(workspaces).set({ privacyNotice: "Custom notice." }).where(eq(workspaces.id, s.workspaceId));
    expect((await take(s.token)).json().privacyNotice).toBe("Custom notice.");
  });

  it("begin starts an attempt and counts one candidate", async () => {
    const s = await setup(100);
    const res = await begin(s.token, { fields: [" Bea Lane ", "9 Dec"], consent: true });
    expect(res.statusCode).toBe(201);
    const [a] = await t.adminDb.select().from(attempts).where(eq(attempts.id, res.json().attemptId));
    expect(a).toMatchObject({
      workspaceId: s.workspaceId,
      invitationId: s.invitationId,
      status: "in_progress",
      fields: [
        { title: "Candidate name", value: "Bea Lane" },
        { title: "Assessment date", value: "9 Dec" },
      ],
    });
    expect(a!.consentAt.getTime()).toBe(t.clock.now);
    expect(a!.clock).toMatchObject({ startedAt: t.clock.now, timeFactor: 2, sectionIndex: 0, timedOut: [] });
    expect(a!.drawn.sections).toHaveLength(file.sections.length);
    expect(await startedOf(s.workspaceId)).toBe(1);
    const v = (await take(s.token)).json();
    expect(v.state).toBe("in_progress");
    expect(v.intro).toBeNull();
    expect((await begin(s.token)).statusCode).toBe(409);
    expect(await startedOf(s.workspaceId)).toBe(1);
  });

  it("begin needs consent and required fields", async () => {
    const s = await setup();
    expect((await begin(s.token, { fields: ["a", "b"] })).statusCode).toBe(400);
    expect((await begin(s.token, { fields: ["a", "b"], consent: false })).statusCode).toBe(400);
    const missing = await begin(s.token, { fields: ["Bea", "  "], consent: true });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toEqual({ error: "Fill in Assessment date." });
    expect((await begin(s.token, { fields: ["a".repeat(201), "b"], consent: true })).statusCode).toBe(400);
    expect(await startedOf(s.workspaceId)).toBe(0);
    expect(await attemptsOf(s.workspaceId)).toHaveLength(0);
    expect((await begin(s.token)).statusCode).toBe(201);
  });

  it("parallel begins start one attempt and count once", async () => {
    const s = await setup();
    const results = await Promise.all(Array.from({ length: 5 }, () => begin(s.token)));
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(4);
    expect(await startedOf(s.workspaceId)).toBe(1);
    expect(await attemptsOf(s.workspaceId)).toHaveLength(1);
  });

  it("begin at the cap is refused and admins are emailed once", async () => {
    const s = await setup(0, 1);
    const other = await invite(s.workspaceId, s.projectId);
    t.mailer.sent.length = 0;
    expect((await begin(s.token)).statusCode).toBe(201);
    expect(t.mailer.sent).toHaveLength(1);
    const refused = await begin(other.token);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: UNAVAILABLE });
    expect(await startedOf(s.workspaceId)).toBe(1);
    expect(t.mailer.sent).toHaveLength(1);
    expect((await take(other.token)).json().state).toBe("unavailable");
  });

  it("begins racing for the last place start one and email once", async () => {
    const s = await setup(0, 1);
    const rivals = [await invite(s.workspaceId, s.projectId), await invite(s.workspaceId, s.projectId)];
    t.mailer.sent.length = 0;
    const res = await Promise.all([begin(s.token), ...rivals.map((r) => begin(r.token))]);
    expect(res.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(res.filter((r) => r.statusCode === 409)).toHaveLength(2);
    expect(t.mailer.sent).toHaveLength(1);
    expect(await startedOf(s.workspaceId)).toBe(1);
  });

  it("an expired, archived or file-less invitation can't begin", async () => {
    const e = await setup();
    await t.adminDb
      .update(invitations)
      .set({ expiresAt: new Date(t.clock.now - 1) })
      .where(eq(invitations.id, e.invitationId));
    const expired = await begin(e.token);
    expect(expired.statusCode).toBe(409);
    expect(expired.json().error).toMatch(/expired/);
    expect((await take(e.token)).json()).toMatchObject({ state: "expired", intro: null });

    const a = await setup();
    await t.adminDb.update(projects).set({ archived: true }).where(eq(projects.id, a.projectId));
    expect((await begin(a.token)).statusCode).toBe(409);
    expect((await take(a.token)).json().state).toBe("closed");

    const b = await setup();
    await t.adminDb.update(projects).set({ assessment: null, fileName: null }).where(eq(projects.id, b.projectId));
    expect((await begin(b.token)).statusCode).toBe(409);
    expect((await take(b.token)).json().state).toBe("closed");
    for (const s of [e, a, b]) expect(await startedOf(s.workspaceId)).toBe(0);
  });

  it("a started attempt stays in progress after the link expires or the project is archived", async () => {
    const s = await setup();
    expect((await begin(s.token)).statusCode).toBe(201);
    await t.adminDb
      .update(invitations)
      .set({ expiresAt: new Date(t.clock.now - 1) })
      .where(eq(invitations.id, s.invitationId));
    await t.adminDb.update(projects).set({ archived: true }).where(eq(projects.id, s.projectId));
    expect((await take(s.token)).json().state).toBe("in_progress");
  });

  it("the drawn copy doesn't change when the question file is edited later", async () => {
    const s = await setup();
    const id = (await begin(s.token)).json().attemptId;
    const [before] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
    await t.adminDb
      .update(projects)
      .set({ assessment: { ...file, title: "Edited", sections: [] } })
      .where(eq(projects.id, s.projectId));
    const [after] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
    expect(after!.drawn).toEqual(before!.drawn);
    expect(after!.drawn.title).toBe(file.title);
  });

  it("a test whose time ran out shows submitted, graded and marked automatic", async () => {
    const s = await setup();
    const id = (await begin(s.token)).json().attemptId;
    const started = t.clock.now;
    t.clock.now = started + 7 * 60_000;
    try {
      const v = (await take(s.token)).json();
      expect(v).toMatchObject({ state: "submitted", autoSubmitted: true, submittedAt: started + 6 * 60_000, intro: null });
      const [a] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
      expect(a).toMatchObject({ status: "submitted", score: { total: 0, max: expect.any(Number) } });
      expect(a!.clock.timedOut.length).toBeGreaterThan(0);
      expect((await begin(s.token)).statusCode).toBe(409);
    } finally {
      t.clock.now = started;
    }
  });

  it("a forged or unknown token is refused", async () => {
    const s = await setup();
    expect((await take("nonsense")).statusCode).toBe(404);
    expect((await begin("nonsense")).statusCode).toBe(404);
    const unknown = signLink(SECRET, s.workspaceId, "00000000-0000-4000-8000-000000000000");
    expect((await take(unknown)).statusCode).toBe(404);
    expect((await begin(unknown)).statusCode).toBe(404);
  });
});
