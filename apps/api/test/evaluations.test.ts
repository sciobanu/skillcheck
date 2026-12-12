import { gradeAttempt } from "@skillcheck/engine";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { attempts, candidates, invitations, projects } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const MIN = 60_000;
const FIELDS = [
  { title: "Candidate name", value: "Bea Lane" },
  // The server writes the day the candidate began, whatever the browser sent.
  { title: "Assessment date", value: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) },
];

describe("evaluations", () => {
  let t: T;
  let base: number;
  beforeAll(async () => {
    t = await testApp();
    base = t.clock.now;
  });
  afterAll(() => t.close());
  beforeEach(() => {
    t.clock.now = base;
  });

  const kit = takeKit(() => t);
  let n = 0;
  /** A member session with a project holding the support file. */
  async function setup() {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme Hiring", name: "Ana", email: `eval${++n}@example.com`, password: PASSWORD, acceptDpa: true },
    });
    const { workspaceId } = res.json() as { workspaceId: string };
    const cookie = `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name: "Support", assessment: supportFile, fileName: "q.json", status: "active" })
      .returning();
    return { workspaceId, cookie, projectId: p!.id };
  }
  /** Invites a candidate with the given name; returns the link token and ids. */
  async function inviteNamed(s: { workspaceId: string; projectId: string }, name: string) {
    const inv = await kit.invite(s.workspaceId, s.projectId);
    const [i] = await t.adminDb.select().from(invitations).where(eq(invitations.id, inv.invitationId));
    await t.adminDb.update(candidates).set({ name }).where(eq(candidates.id, i!.candidateId));
    return { ...inv, candidateId: i!.candidateId };
  }
  const get = (cookie: string, url: string) => t.app.inject({ method: "GET", url, headers: { cookie } });
  const list = (cookie: string, projectId: string) => get(cookie, `/api/projects/${projectId}/evaluations`);
  const detail = (cookie: string, attemptId: string) => get(cookie, `/api/evaluations/${attemptId}`);
  const review = (cookie: string, attemptId: string, payload: object) =>
    t.app.inject({ method: "PUT", url: `/api/evaluations/${attemptId}/review`, headers: { cookie }, payload });
  const clear = (cookie: string, attemptId: string) =>
    t.app.inject({ method: "DELETE", url: `/api/evaluations/${attemptId}/review`, headers: { cookie } });
  const take = (method: "PUT" | "POST", token: string, path: string, payload: object) =>
    t.app.inject({ method, url: `/api/take/${token}/${path}`, payload });
  const row = async (id: string) => (await t.adminDb.select().from(attempts).where(eq(attempts.id, id)))[0]!;

  async function start(token: string): Promise<string> {
    const res = await kit.begin(token);
    expect(res.statusCode).toBe(201);
    return res.json().attemptId as string;
  }
  /** Answers every question correctly, one minute per section, and submits. */
  async function finish(token: string, attemptId: string) {
    const drawn = (await row(attemptId)).drawn;
    for (const [i, s] of drawn.sections.entries()) {
      const answers = Object.fromEntries(s.questions.map((q) => [q.id, q.correctAnswers]));
      expect((await take("PUT", token, "answers", { sectionIndex: i, offline: false, answers })).statusCode).toBe(200);
      t.clock.now += MIN;
      const last = i === drawn.sections.length - 1;
      expect((await take("POST", token, last ? "submit" : "next", { sectionIndex: i })).statusCode).toBe(200);
    }
    return drawn;
  }
  /** Starts an attempt and lets its time run out. */
  async function startAndTimeOut(token: string) {
    const id = await start(token);
    t.clock.now += 60 * MIN;
    return id;
  }

  it("the list has one row per invitation with status, score and sections", async () => {
    const s = await setup();
    const cleo = await inviteNamed(s, "Cleo Ward");
    const ada = await inviteNamed(s, "Ada Byrne");
    const ben = await inviteNamed(s, "Ben Ortiz");
    const adaAttempt = await start(ada.token);
    // Event times are clamped to the server's clock, so let some time pass first.
    t.clock.now += 10_000;
    await take("POST", ada.token, "events", {
      events: [
        { t: base + 1_000, k: "leave" },
        { t: base + 4_000, k: "return" },
        { t: base + 5_000, k: "paste" },
        { t: base + 6_000, k: "capture" },
      ],
    });
    const drawn = await finish(ada.token, adaAttempt);
    await start(ben.token);
    const grade = gradeAttempt(drawn, (await row(adaAttempt)).answers);

    const res = await list(s.cookie, s.projectId);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.project).toEqual({ id: s.projectId, name: "Support", totalTimeMinutes: 6, sectionIds: ["A", "B"] });
    expect(body.rows.map((r: { candidate: { name: string } }) => r.candidate.name)).toEqual([
      "Ada Byrne",
      "Ben Ortiz",
      "Cleo Ward",
    ]);
    expect(body.rows[0]).toEqual({
      invitationId: ada.invitationId,
      candidate: { id: ada.candidateId, name: "Ada Byrne", email: expect.stringMatching(/@example\.test$/), extraTime: 0 },
      status: "submitted",
      attempts: 1,
      attemptId: adaAttempt,
      score: { total: grade.max, max: grade.max, result: "ok" },
      sections: grade.sections.map((x) => ({ id: x.id, points: x.max, max: x.max })),
      review: null,
      startedAt: base,
      submittedAt: base + 10_000 + 2 * MIN,
      timeSpentMs: 10_000 + 2 * MIN,
      autoSubmitted: false,
      timeFactor: 1,
      activity: { leaves: 1, awayMs: 3_000, copies: 0, pastes: 1, captures: 1, selects: 0, closes: 0, closedMs: 0 },
      fields: FIELDS,
    });
    const empty = {
      attemptId: null,
      score: null,
      sections: [],
      review: null,
      startedAt: null,
      submittedAt: null,
      timeSpentMs: null,
      autoSubmitted: false,
      timeFactor: 1,
      activity: null,
      fields: [],
    };
    expect(body.rows[1]).toMatchObject({ invitationId: ben.invitationId, status: "in_progress", attempts: 1, ...empty });
    expect(body.rows[2]).toMatchObject({ invitationId: cleo.invitationId, status: "not_started", attempts: 0, ...empty });
  });

  it("the list submits attempts whose time ran out", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await startAndTimeOut(inv.token);
    const [r] = (await list(s.cookie, s.projectId)).json().rows;
    expect(r).toMatchObject({
      status: "submitted",
      attemptId: id,
      score: { total: 0, result: "fail" },
      submittedAt: base + 6 * MIN,
      timeSpentMs: 6 * MIN,
      autoSubmitted: true,
    });
    expect((await row(id)).status).toBe("submitted");
  });

  it("a retake in progress shows in progress with the last submitted score", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const first = await startAndTimeOut(inv.token);
    const before = (await list(s.cookie, s.projectId)).json().rows[0];
    expect(
      (await t.app.inject({ method: "POST", url: `/api/invitations/${inv.invitationId}/retake`, headers: { cookie: s.cookie } }))
        .statusCode,
    ).toBe(200);
    await start(inv.token);
    const [r] = (await list(s.cookie, s.projectId)).json().rows;
    expect(r).toEqual({ ...before, status: "in_progress", attempts: 2 });
    expect(r.attemptId).toBe(first);
  });

  it("the detail includes answer keys, grade, activity and previous attempts", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const first = await startAndTimeOut(inv.token);
    await t.app.inject({ method: "POST", url: `/api/invitations/${inv.invitationId}/retake`, headers: { cookie: s.cookie } });
    const secondStart = t.clock.now;
    const second = await start(inv.token);
    await take("PUT", inv.token, "flags", { questionId: (await row(second)).drawn.sections[0]!.questions[0]!.id, flagged: true });
    t.clock.now += 1_000;
    await take("POST", inv.token, "events", { events: [{ t: secondStart + 1_000, k: "copy" }] });
    const drawn = await finish(inv.token, second);
    const stored = await row(second);

    const res = await detail(s.cookie, second);
    expect(res.statusCode).toBe(200);
    const d = res.json();
    expect(d).toEqual({
      attemptId: second,
      invitationId: inv.invitationId,
      project: { id: s.projectId, name: "Support", status: "active" },
      candidate: { id: inv.candidateId, name: "Ada Byrne", email: expect.any(String), extraTime: 0 },
      status: "submitted",
      drawn,
      answers: stored.answers,
      flags: [drawn.sections[0]!.questions[0]!.id],
      qtimes: {},
      events: [{ t: secondStart + 1_000, k: "copy", s: 0 }],
      offlineLateAnswers: 0,
      fields: FIELDS,
      clock: {
        startedAt: secondStart,
        submittedAt: secondStart + 1_000 + 2 * MIN,
        autoSubmitted: false,
        timeFactor: 1,
        sectionTimes: { A: 1_000 + MIN, B: MIN },
        timedOut: [],
      },
      grade: gradeAttempt(drawn, stored.answers),
      review: null,
      previous: [{ attemptId: first, startedAt: base, submittedAt: base + 6 * MIN, score: (await row(first)).score }],
      canRetake: true,
    });
    expect(res.body).toContain("correctAnswers");

    const old = (await detail(s.cookie, first)).json();
    expect(old.previous).toEqual([
      { attemptId: second, startedAt: secondStart, submittedAt: secondStart + 1_000 + 2 * MIN, score: stored.score },
    ]);
    expect(old.clock).toMatchObject({ autoSubmitted: true, timedOut: ["A", "B"] });
  });

  it("an attempt in progress has no grade and can't be retaken", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await start(inv.token);
    const d = (await detail(s.cookie, id)).json();
    expect(d).toMatchObject({ status: "in_progress", grade: null, previous: [], canRetake: false });
    expect(d.clock.submittedAt).toBeNull();
  });

  it("saving a decision records who and when, and saving again overwrites it", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await startAndTimeOut(inv.token);
    const first = await review(s.cookie, id, { decision: "hold", note: "  Call back next week.  " });
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ decision: "hold", note: "Call back next week.", decidedBy: "Ana", decidedAt: t.clock.now });

    t.clock.now += MIN;
    const again = await review(s.cookie, id, { decision: "advance", note: "" });
    const view = { decision: "advance", note: "", decidedBy: "Ana", decidedAt: t.clock.now };
    expect(again.json()).toEqual(view);
    expect((await list(s.cookie, s.projectId)).json().rows[0].review).toEqual(view);
    expect((await detail(s.cookie, id)).json().review).toEqual(view);
  });

  it("a decision on an attempt in progress is refused", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await start(inv.token);
    const res = await review(s.cookie, id, { decision: "reject", note: "" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This attempt isn't submitted yet." });
  });

  it("clearing a decision removes it", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await startAndTimeOut(inv.token);
    await review(s.cookie, id, { decision: "reject", note: "No." });
    expect((await clear(s.cookie, id)).statusCode).toBe(204);
    expect((await detail(s.cookie, id)).json().review).toBeNull();
    expect((await list(s.cookie, s.projectId)).json().rows[0].review).toBeNull();
    expect((await clear(s.cookie, id)).statusCode).toBe(204);
  });

  it("another workspace's project or attempt is not found", async () => {
    const a = await setup();
    const b = await setup();
    const inv = await inviteNamed(a, "Ada Byrne");
    const id = await startAndTimeOut(inv.token);
    const project = { error: "Project not found." };
    const result = { error: "Result not found." };
    expect((await list(b.cookie, a.projectId)).json()).toEqual(project);
    expect((await list(b.cookie, a.projectId)).statusCode).toBe(404);
    expect((await list(b.cookie, "not-a-uuid")).statusCode).toBe(404);
    for (const res of [
      await detail(b.cookie, id),
      await detail(b.cookie, "not-a-uuid"),
      await review(b.cookie, id, { decision: "advance", note: "" }),
      await clear(b.cookie, id),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(result);
    }
    expect((await detail(a.cookie, id)).json().review).toBeNull();
    expect((await t.app.inject({ method: "GET", url: `/api/evaluations/${id}` })).statusCode).toBe(401);
  });

  it("a note longer than 2000 characters is refused", async () => {
    const s = await setup();
    const inv = await inviteNamed(s, "Ada Byrne");
    const id = await startAndTimeOut(inv.token);
    expect((await review(s.cookie, id, { decision: "advance", note: "x".repeat(2001) })).statusCode).toBe(400);
    expect((await review(s.cookie, id, { decision: "maybe", note: "" })).statusCode).toBe(400);
    expect((await review(s.cookie, id, { decision: "advance", note: "x".repeat(2000) })).statusCode).toBe(200);
  });
});
