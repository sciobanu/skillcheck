import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";
import { signLink } from "../src/candidates/links.js";
import { attempts, invitations, projects, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { SECRET, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const file = supportFile;
const UNAVAILABLE = "This assessment isn't available right now. The hiring team has been told.";

describe("take view and begin", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const { invite, setup, take, begin, startedOf, attemptsOf } = takeKit(() => t);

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

  it("the take view carries the brand", async () => {
    const s = await setup();
    expect((await take(s.token)).json()).toMatchObject({ brandColor: "#0b57d0", logoUrl: null });
    const logo = { type: "image/png", data: "iVBORw0KGgo=", width: 120, height: 40, hash: "0123456789abcdef" };
    await t.adminDb.update(workspaces).set({ brandColor: "#aa3300", logo }).where(eq(workspaces.id, s.workspaceId));
    expect((await take(s.token)).json()).toMatchObject({
      brandColor: "#aa3300",
      logoUrl: `/api/logos/${s.workspaceId}/0123456789abcdef`,
    });
  });

  it("begin starts an attempt and counts one candidate", async () => {
    const s = await setup(100);
    // Whatever the browser sends for the date field, the server writes the day the candidate begins.
    const res = await begin(s.token, { fields: [" Bea Lane ", "9 Dec"], consent: true });
    expect(res.statusCode).toBe(201);
    const [a] = await t.adminDb.select().from(attempts).where(eq(attempts.id, res.json().attemptId));
    expect(a).toMatchObject({
      workspaceId: s.workspaceId,
      invitationId: s.invitationId,
      status: "in_progress",
      fields: [
        { title: "Candidate name", value: "Bea Lane" },
        { title: "Assessment date", value: new Date(t.clock.now).toISOString().slice(0, 10) },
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
    const missing = await begin(s.token, { fields: ["  ", "b"], consent: true });
    expect(missing.statusCode).toBe(400);
    expect(missing.json()).toEqual({ error: "Fill in Candidate name." });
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
    await t.adminDb.update(projects).set({ status: "archived" }).where(eq(projects.id, a.projectId));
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
    await t.adminDb.update(projects).set({ status: "archived" }).where(eq(projects.id, s.projectId));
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
