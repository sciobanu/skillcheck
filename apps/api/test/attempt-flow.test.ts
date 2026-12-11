import { gradeAttempt, type AssessmentFile } from "@skillcheck/engine";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { attempts } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const MIN = 60_000;
const failing = vi.hoisted(() => ({ notify: false }));
vi.mock("../src/usage/service.js", async (orig) => {
  const real = await orig<typeof import("../src/usage/service.js")>();
  return {
    ...real,
    notifyCapReached: (...args: Parameters<typeof real.notifyCapReached>) => {
      if (failing.notify) return Promise.reject(Object.assign(new Error("db down"), { code: "57P01" }));
      return real.notifyCapReached(...args);
    },
  };
});
const MISMATCH = "These answers don't match the questions.";

describe("the attempt flow", () => {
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

  const { invite, setup, begin, take, startedOf } = takeKit(() => t);
  const call = (method: "GET" | "PUT" | "POST", token: string, path: string, payload?: object) =>
    t.app.inject({ method, url: `/api/take/${token}/${path}`, payload });
  const view = (token: string) => call("GET", token, "attempt");
  const put = (token: string, body: object) => call("PUT", token, "answers", body);
  const next = (token: string, sectionIndex: number) => call("POST", token, "next", { sectionIndex });
  const submit = (token: string, sectionIndex: number) => call("POST", token, "submit", { sectionIndex });
  const row = async (id: string) => (await t.adminDb.select().from(attempts).where(eq(attempts.id, id)))[0]!;
  /** A started attempt: the signed link, its workspace and the stored attempt. */
  async function started(assessment: AssessmentFile = supportFile, extraTime = 0) {
    const s = await setup(extraTime, undefined, assessment);
    const id = (await begin(s.token)).json().attemptId as string;
    return { ...s, id, drawn: (await row(id)).drawn };
  }
  const q = (drawn: AssessmentFile, section: number, question: number) => drawn.sections[section]!.questions[question]!;

  it("there is no attempt before begin", async () => {
    const s = await setup();
    const res = await view(s.token);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "This assessment hasn't started." });
    expect((await call("GET", "nonsense", "attempt")).statusCode).toBe(404);
  });

  it("the attempt view never contains answer keys", async () => {
    const s = await started();
    const res = await view(s.token);
    expect(res.statusCode).toBe(200);
    const v = res.json();
    expect(v).toMatchObject({
      status: "in_progress",
      serverNow: base,
      sectionIndex: 0,
      answers: {},
      flags: [],
      submittedAt: null,
      autoSubmitted: false,
      deadlines: { section: base + 2 * MIN, total: base + 6 * MIN },
    });
    expect(v.section.questions).toHaveLength(s.drawn.sections[0]!.questions.length);
    for (const word of ["correctAnswers", "points", "answerExplanation", "hrOnly", "totalPoints"]) {
      expect(res.body).not.toContain(word);
    }
  });

  it("answers are saved as they are given and returned on reload", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    const b = q(s.drawn, 0, 1);
    const res = await put(s.token, {
      sectionIndex: 0,
      offline: false,
      answers: { [a.id]: [a.options[0]!], [b.id]: [b.options[1]!] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ accepted: [a.id, b.id], rejected: [] });
    expect((await view(s.token)).json().answers).toEqual({ [a.id]: [a.options[0]], [b.id]: [b.options[1]] });
    // Changing and clearing.
    await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[1]!], [b.id]: [] } });
    expect((await view(s.token)).json().answers).toEqual({ [a.id]: [a.options[1]] });
    expect((await row(s.id)).answers).toEqual({ [a.id]: [a.options[1]] });
  });

  it("malformed answers are refused and nothing is stored", async () => {
    const s = await started();
    const ok = q(s.drawn, 0, 0);
    const other = q(s.drawn, 1, 0);
    const radio = q(s.drawn, 0, 0);
    expect(radio.type).toBe("RADIO");
    const bad = [
      { [ok.id]: [ok.options[0]!], [other.id]: [other.options[0]!] }, // a question from another section
      { [ok.id]: ["Not an option"] },
      { [ok.id]: [ok.options[0]!, ok.options[1]!] }, // two options on a RADIO
      { [ok.id]: [ok.options[0]!, ok.options[0]!] }, // duplicate
      { nope: ["x"] }, // unknown question
    ];
    for (const answers of bad) {
      const res = await put(s.token, { sectionIndex: 0, offline: false, answers });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: MISMATCH });
    }
    expect((await put(s.token, { sectionIndex: 7, offline: false, answers: {} })).statusCode).toBe(400);
    expect((await row(s.id)).answers).toEqual({});
  });

  it("a late answer within grace counts after the section closed by time", async () => {
    const s = await started(supportFile);
    const a = q(s.drawn, 0, 0);
    const b = q(s.drawn, 0, 1);
    t.clock.now = base + 2 * MIN + 3000;
    const late = await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[0]!] } });
    expect(late.json()).toMatchObject({ accepted: [a.id], rejected: [], view: { sectionIndex: 1 } });
    t.clock.now = base + 2 * MIN + 6000;
    const tooLate = await put(s.token, { sectionIndex: 0, offline: false, answers: { [b.id]: [b.options[0]!] } });
    expect(tooLate.json()).toMatchObject({ accepted: [], rejected: [b.id] });
    // An offline report gets the longer grace.
    const offline = await put(s.token, { sectionIndex: 0, offline: true, answers: { [b.id]: [b.options[0]!] } });
    expect(offline.json()).toMatchObject({ accepted: [b.id], rejected: [] });
    expect((await row(s.id)).answers).toEqual({ [a.id]: [a.options[0]], [b.id]: [b.options[0]] });
    // Only the answer let in by the offline report is counted, for the reviewers.
    expect((await row(s.id)).offlineLateAnswers).toBe(1);
  });

  it("an answer for a section left with Next is rejected", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    expect((await next(s.token, 0)).json().sectionIndex).toBe(1);
    const res = await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[0]!] } });
    expect(res.json()).toMatchObject({ accepted: [], rejected: [a.id] });
    expect((await row(s.id)).answers).toEqual({});
  });

  it("an answer for a later section is rejected", async () => {
    const s = await started();
    const b = q(s.drawn, 1, 0);
    const res = await put(s.token, { sectionIndex: 1, offline: false, answers: { [b.id]: [b.options[0]!] } });
    expect(res.json()).toMatchObject({ accepted: [], rejected: [b.id] });
  });

  it("a closed page is submitted at the deadline on the next read", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.correctAnswers[0]!] } });
    t.clock.now = base + 9 * MIN;
    const v = (await view(s.token)).json();
    expect(v).toMatchObject({
      status: "submitted",
      section: null,
      deadlines: null,
      answers: {},
      flags: [],
      submittedAt: base + 6 * MIN,
      autoSubmitted: true,
      serverNow: base + 9 * MIN,
    });
    const stored = await row(s.id);
    expect(stored.status).toBe("submitted");
    const g = gradeAttempt(stored.drawn, stored.answers);
    expect(stored.score).toEqual({ total: g.total, max: g.max, result: g.result });
    expect(stored.score!.total).toBeGreaterThan(0);
  });

  it("the attempt and take views name the attempt by its start time", async () => {
    const s = await started();
    expect((await view(s.token)).json().startedAt).toBe(base);
    t.clock.now = base + 6 * MIN + 1000;
    expect((await view(s.token)).json()).toMatchObject({ status: "submitted", startedAt: base });
    expect((await take(s.token)).json()).toMatchObject({ state: "submitted", startedAt: base });
  });

  it("a late answer within grace after submission by time is counted and rescored", async () => {
    const s = await started();
    const last = s.drawn.sections.length - 1;
    const a = q(s.drawn, last, 0);
    t.clock.now = base + 6 * MIN + 3000;
    const res = await put(s.token, { sectionIndex: last, offline: false, answers: { [a.id]: [a.correctAnswers[0]!] } });
    expect(res.json()).toMatchObject({ accepted: [a.id], view: { status: "submitted", autoSubmitted: true } });
    const stored = await row(s.id);
    const g = gradeAttempt(stored.drawn, stored.answers);
    expect(g.total).toBeGreaterThan(0);
    expect(stored.score).toEqual({ total: g.total, max: g.max, result: g.result });
    t.clock.now = base + 6 * MIN + 6000;
    const late = await put(s.token, { sectionIndex: last, offline: false, answers: { [a.id]: [] } });
    expect(late.json()).toMatchObject({ accepted: [], rejected: [a.id] });
    expect((await row(s.id)).score).toEqual(stored.score);
  });

  it("a timed section moves on by itself", async () => {
    const s = await started(supportFile);
    expect((await view(s.token)).json().deadlines).toEqual({ section: base + 2 * MIN, total: base + 6 * MIN });
    t.clock.now = base + 2 * MIN + 1;
    const v = (await view(s.token)).json();
    expect(v).toMatchObject({ status: "in_progress", sectionIndex: 1, deadlines: { section: base + 6 * MIN } });
    expect(v.section.index).toBe(1);
    expect((await row(s.id)).clock.timedOut).toEqual([s.drawn.sections[0]!.id]);
  });

  it("next and submit are idempotent for a stale section index", async () => {
    const s = await started();
    expect((await next(s.token, 0)).json()).toMatchObject({ sectionIndex: 1, status: "in_progress" });
    const again = await next(s.token, 0);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ sectionIndex: 1, status: "in_progress" });
    expect((await submit(s.token, 0)).json()).toMatchObject({ sectionIndex: 1, status: "in_progress" });
    expect((await next(s.token, 1)).json()).toMatchObject({ sectionIndex: 1, status: "in_progress" }); // last section
    const done = (await submit(s.token, 1)).json();
    expect(done).toMatchObject({ status: "submitted", autoSubmitted: false, submittedAt: base });
    expect((await submit(s.token, 1)).json()).toEqual({ ...done, serverNow: base });
    expect((await next(s.token, 1)).json()).toMatchObject({ status: "submitted" });
  });

  it("submit before the last section is refused", async () => {
    const s = await started();
    const res = await submit(s.token, 0);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "This isn't the last section." });
    expect((await row(s.id)).status).toBe("in_progress");
  });

  it("submit scores the attempt with the engine", async () => {
    const s = await started();
    const answers: Record<string, string[]> = {};
    for (const sec of s.drawn.sections) for (const question of sec.questions) answers[question.id] = question.correctAnswers;
    for (const [i, sec] of s.drawn.sections.entries()) {
      const mine = Object.fromEntries(sec.questions.map((x) => [x.id, answers[x.id]!]));
      expect((await put(s.token, { sectionIndex: i, offline: false, answers: mine })).json().rejected).toEqual([]);
      if (i < s.drawn.sections.length - 1) await next(s.token, i);
    }
    t.clock.now = base + MIN;
    const res = await submit(s.token, s.drawn.sections.length - 1);
    expect(res.json()).toMatchObject({ status: "submitted", autoSubmitted: false, submittedAt: base + MIN });
    const stored = await row(s.id);
    const g = gradeAttempt(stored.drawn, stored.answers);
    expect(g.total).toBe(g.max);
    expect(stored.score).toEqual({ total: g.total, max: g.max, result: g.result });
    expect(stored.status).toBe("submitted");
  });

  it("flags and per-question time are stored", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    const b = q(s.drawn, 0, 1);
    const other = q(s.drawn, 1, 0);
    const flag = (questionId: string, flagged: boolean) => call("PUT", s.token, "flags", { questionId, flagged });
    expect((await flag(a.id, true)).json().flags).toEqual([a.id]);
    expect((await flag(b.id, true)).json().flags.sort()).toEqual([a.id, b.id].sort());
    expect((await flag(a.id, false)).json().flags).toEqual([b.id]);
    expect((await flag(other.id, true)).statusCode).toBe(400);
    expect((await flag("nope", true)).statusCode).toBe(400);
    expect((await row(s.id)).flags).toEqual({ [b.id]: true });

    const body = (times: object) => ({ sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[0]!] }, times });
    await put(s.token, body({ [a.id]: 1500, [b.id]: -5, [other.id]: 100, nope: 5 }));
    await put(s.token, body({ [a.id]: 500, [b.id]: 3_600_001 }));
    expect((await row(s.id)).qtimes).toEqual({ [a.id]: 2000 });
  });

  it("activity events are clamped and capped at 400", async () => {
    const s = await started();
    t.clock.now = base + MIN;
    const post = (events: object[]) => call("POST", s.token, "events", { events });
    const res = await post([
      { t: base - 5000, k: "leave" },
      { t: base + 10 * MIN, k: "return" },
      { t: base + 30_000, k: "copy" },
    ]);
    expect(res.statusCode).toBe(204);
    expect((await row(s.id)).events).toEqual([
      { t: base, k: "leave", s: 0 },
      { t: base + MIN, k: "return", s: 0 },
      { t: base + 30_000, k: "copy", s: 0 },
    ]);
    expect((await post([])).statusCode).toBe(400);
    expect((await post(Array.from({ length: 51 }, () => ({ t: base, k: "paste" })))).statusCode).toBe(400);
    expect((await post([{ t: base, k: "click" }])).statusCode).toBe(400);
    for (let i = 0; i < 8; i++) await post(Array.from({ length: 50 }, () => ({ t: base + 1, k: "paste" })));
    const events = (await row(s.id)).events;
    expect(events).toHaveLength(400);
    expect(events[3]).toEqual({ t: base + 1, k: "paste", s: 0 });
  });

  it("a started attempt keeps working after the cap is reached", async () => {
    const s = await setup(0, 1);
    const other = await invite(s.workspaceId, s.projectId);
    const id = (await begin(s.token)).json().attemptId as string;
    const drawn = (await row(id)).drawn;
    expect((await begin(other.token)).statusCode).toBe(409);
    expect(await startedOf(s.workspaceId)).toBe(1);
    const a = q(drawn, 0, 0);
    const res = await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[0]!] } });
    expect(res.json().accepted).toEqual([a.id]);
    await next(s.token, 0);
    expect((await submit(s.token, 1)).json().status).toBe("submitted");
  });

  it("another link can't reach this attempt", async () => {
    const s = await started();
    const other = await invite(s.workspaceId, s.projectId);
    expect((await view(other.token)).statusCode).toBe(404);
    expect((await begin(other.token)).statusCode).toBe(201);
    const a = q(s.drawn, 0, 0);
    await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[0]!] } });
    expect((await view(other.token)).json().answers).toEqual({});
    expect((await next(other.token, 0)).json().sectionIndex).toBe(1);
    expect((await view(s.token)).json()).toMatchObject({ sectionIndex: 0, answers: { [a.id]: [a.options[0]] } });
    expect((await row(s.id)).status).toBe("in_progress");
  });

  it("parallel saves are all kept", async () => {
    const s = await started();
    const qs = s.drawn.sections[0]!.questions;
    const res = await Promise.all(
      qs.map((x) => put(s.token, { sectionIndex: 0, offline: false, answers: { [x.id]: [x.options[0]!] } })),
    );
    expect(res.map((r) => r.statusCode)).toEqual(qs.map(() => 200));
    expect(Object.keys((await row(s.id)).answers).sort()).toEqual(qs.map((x) => x.id).sort());
  });

  it("a read racing an answer save doesn't lose the answer at the deadline", async () => {
    const s = await started();
    const a = q(s.drawn, 1, 0);
    t.clock.now = base + 6 * MIN + 1000;
    const res = await Promise.all([
      view(s.token),
      put(s.token, { sectionIndex: 1, offline: false, answers: { [a.id]: [a.correctAnswers[0]!] } }),
      view(s.token),
    ]);
    expect(res.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    const stored = await row(s.id);
    expect(stored.answers).toEqual({ [a.id]: a.correctAnswers });
    expect(stored.score!.total).toBe(gradeAttempt(stored.drawn, stored.answers).total);
  });

  it("the grace edge: end + 5000 ms is accepted, end + 5001 ms is rejected", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    const answers = { [a.id]: [a.options[0]!] };
    const end = base + 2 * MIN;
    t.clock.now = end + 5000;
    expect((await put(s.token, { sectionIndex: 0, offline: false, answers })).json()).toMatchObject({
      accepted: [a.id],
    });
    t.clock.now = end + 5001;
    expect((await put(s.token, { sectionIndex: 0, offline: false, answers: { [a.id]: [a.options[1]!] } })).json()).toMatchObject({
      accepted: [],
      rejected: [a.id],
    });
    expect((await row(s.id)).answers).toEqual(answers);
  });

  it("flags and events on a submitted attempt are not stored", async () => {
    const s = await started();
    const a = q(s.drawn, 0, 0);
    await call("PUT", s.token, "flags", { questionId: a.id, flagged: true });
    t.clock.now = base + 7 * MIN;
    const flag = await call("PUT", s.token, "flags", { questionId: a.id, flagged: false });
    expect(flag.statusCode).toBe(400);
    const ev = await call("POST", s.token, "events", { events: [{ t: base + MIN, k: "leave" }] });
    expect(ev.statusCode).toBe(204);
    const stored = await row(s.id);
    expect(stored.status).toBe("submitted");
    expect(stored.flags).toEqual({ [a.id]: true });
    expect(stored.events).toEqual([]);
  });

  it("a failing cap notice doesn't turn begin into a 500", async () => {
    const s = await setup(0, 1);
    const other = await invite(s.workspaceId, s.projectId);
    failing.notify = true;
    try {
      expect((await begin(s.token)).statusCode).toBe(201);
      const refused = await begin(other.token);
      expect(refused.statusCode).toBe(409);
      expect(refused.json().error).toMatch(/isn't available/);
    } finally {
      failing.notify = false;
    }
  });
});
