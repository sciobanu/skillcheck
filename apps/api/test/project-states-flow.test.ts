import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobLog } from "../src/attempts/notify.js";
import { attempts, candidates, invitations, projects } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import type { ProjectStatus } from "../src/projects/states.js";
import { testApp } from "./helpers/app.js";
import { supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;
const PASSWORD = "correct horse battery";
const DAY = 24 * 3600 * 1000;
const ACTIVATE = { error: "Activate the project to invite candidates." };
const SUSPENDED = { error: "This project is suspended. Resume it to invite candidates." };
const ARCHIVED = { error: "This project is archived. Reactivate it to invite candidates." };
const NOT_FOUND = { error: "Project not found." };
const PAUSED = { error: "This assessment is paused. Try again later." };
const CLOSED = { error: "This assessment is closed." };

describe("project states in the candidate flow", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;
  const kit = takeKit(() => t);

  let n = 0;
  /** An organization with its owner, email verified. */
  async function org() {
    const email = `flow-owner${++n}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Northwind",
      name: "Olga",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    expect((await call("POST", "/api/auth/verify", cookieOf(res), { token: tokenIn(lastMailTo(email).text) })).statusCode).toBe(200);
    return { cookie: cookieOf(res), email, ...(res.json() as { userId: string; workspaceId: string }) };
  }
  const act = (cookie: string, id: string, action: string) => call("POST", `/api/projects/${id}/status`, cookie, { action });
  /** A project with a file, moved through the given actions. */
  async function project(cookie: string, path: string[] = [], name = "Support") {
    const res = await call("POST", "/api/projects", cookie, { name });
    const id = (res.json() as { id: string }).id;
    const up = await call("PUT", `/api/projects/${id}/assessment`, cookie, { fileName: "support.json", assessment: supportFile });
    expect(up.statusCode).toBe(200);
    for (const action of path) expect((await act(cookie, id, action)).statusCode, action).toBe(200);
    return id;
  }
  const candidate = async (cookie: string) =>
    (await call("POST", "/api/candidates", cookie, { name: "Bea Lane", email: `flow-bea${++n}@example.test` })).json().id as string;
  const invite = (cookie: string, candidateId: string, projectId: string) =>
    call("POST", `/api/candidates/${candidateId}/invitations`, cookie, { projectId });
  const setStatus = (id: string, status: ProjectStatus, extra: Partial<typeof projects.$inferInsert> = {}) =>
    t.adminDb.update(projects).set({ status, ...extra }).where(eq(projects.id, id));
  const expiryOf = async (id: string) =>
    (await t.adminDb.select().from(invitations).where(eq(invitations.id, id)))[0]!.expiresAt.getTime();

  const takeCall = (method: "PUT" | "POST", token: string, path: string, payload: object) =>
    t.app.inject({ method, url: `/api/take/${token}/${path}`, payload });

  it("invite, resend and retake need an active project", async () => {
    const o = await org();
    const id = await project(o.cookie);
    const c1 = await candidate(o.cookie);
    const c2 = await candidate(o.cookie);
    const draft = (await call("POST", "/api/projects", o.cookie, { name: "Empty" })).json().id as string;
    for (const p of [draft, id]) {
      const res = await invite(o.cookie, c1, p);
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual(ACTIVATE);
    }

    expect((await act(o.cookie, id, "activate")).statusCode).toBe(200);
    const inv = await invite(o.cookie, c1, id);
    expect(inv.statusCode).toBe(201);
    const invitationId = inv.json().id as string;
    // A submitted attempt, so that a retake is possible once the project is active again.
    const [a] = await t.adminDb
      .insert(attempts)
      .values({
        workspaceId: o.workspaceId,
        invitationId,
        seed: "s",
        drawn: supportFile,
        clock: { startedAt: t.clock.now, sectionIndex: 0, sectionStartedAt: t.clock.now, timeFactor: 1, sectionTimes: {}, timedOut: [], status: "submitted", submittedAt: t.clock.now } as never,
        fields: [],
        consentAt: new Date(t.clock.now),
        status: "submitted",
      })
      .returning();
    expect(a).toBeDefined();

    const refused: Array<[string, number, object]> = [
      ["suspend", 409, SUSPENDED],
      ["archive", 409, ARCHIVED],
      ["delete", 404, NOT_FOUND],
    ];
    for (const [action, code, error] of refused) {
      expect((await act(o.cookie, id, action)).statusCode, action).toBe(200);
      const tries = [
        await invite(o.cookie, c2, id),
        await call("POST", `/api/invitations/${invitationId}/resend`, o.cookie),
        await call("POST", `/api/invitations/${invitationId}/retake`, o.cookie),
      ];
      for (const res of tries) {
        expect(res.statusCode, action).toBe(code);
        expect(res.json(), action).toEqual(error);
      }
    }
    expect((await act(o.cookie, id, "restore")).statusCode).toBe(200);
    expect((await act(o.cookie, id, "reactivate")).statusCode).toBe(200);
    expect((await call("POST", `/api/invitations/${invitationId}/resend`, o.cookie)).statusCode).toBe(200);
    expect((await call("POST", `/api/invitations/${invitationId}/retake`, o.cookie)).statusCode).toBe(200);
    expect((await invite(o.cookie, c2, id)).statusCode).toBe(201);
  });

  it("an active project without an assessment refuses invitations", async () => {
    const o = await org();
    const id = await project(o.cookie, ["activate"]);
    const c = await candidate(o.cookie);
    await setStatus(id, "active", { assessment: null });
    const res = await invite(o.cookie, c, id);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "Upload the assessment first." });
  });

  it("candidate link of a suspended project shows paused and begin is refused", async () => {
    const s = await kit.setup();
    await setStatus(s.projectId, "suspended", { suspendedAt: new Date(t.clock.now) });
    expect((await kit.take(s.token)).json()).toMatchObject({ state: "paused", intro: null });
    const res = await kit.begin(s.token);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual(PAUSED);
    expect(await kit.attemptsOf(s.workspaceId)).toHaveLength(0);
  });

  it("attempt in progress continues and submits after suspend and archive", async () => {
    const s = await kit.setup();
    const attemptId = (await kit.begin(s.token)).json().attemptId as string;
    const [row] = await t.adminDb.select().from(attempts).where(eq(attempts.id, attemptId));
    const last = row!.drawn.sections.length - 1;
    const sent = t.mailer.sent.length;

    await setStatus(s.projectId, "suspended", { suspendedAt: new Date(t.clock.now) });
    expect((await kit.take(s.token)).json().state).toBe("in_progress");
    expect((await takeCall("PUT", s.token, "answers", { sectionIndex: 0, offline: false, answers: {} })).statusCode).toBe(200);

    await setStatus(s.projectId, "archived", { suspendedAt: null });
    expect((await kit.take(s.token)).json().state).toBe("in_progress");
    for (let i = 0; i < last; i++) expect((await takeCall("POST", s.token, "next", { sectionIndex: i })).statusCode).toBe(200);

    // Even a project deleted meanwhile lets the candidate finish; nobody is emailed about a deleted project.
    await setStatus(s.projectId, "deleted", { deletedAt: new Date(t.clock.now), statusBeforeDelete: "archived" });
    const done = await takeCall("POST", s.token, "submit", { sectionIndex: last });
    expect(done.statusCode).toBe(200);
    expect(done.json().status).toBe("submitted");
    expect(t.mailer.sent.length).toBe(sent);
  });

  it("resume extends open links by the suspended time", async () => {
    const o = await org();
    const id = await project(o.cookie, ["activate"]);
    const open = (await invite(o.cookie, await candidate(o.cookie), id)).json().id as string;
    // A link that runs out while the project is suspended still gets the lost days back.
    const during = (await invite(o.cookie, await candidate(o.cookie), id)).json().id as string;
    const start = t.clock.now;
    await t.adminDb.update(invitations).set({ expiresAt: new Date(start + 2 * DAY) }).where(eq(invitations.id, during));

    t.clock.now = start + DAY;
    expect((await act(o.cookie, id, "suspend")).statusCode).toBe(200);
    t.clock.now = start + 4 * DAY;
    expect((await act(o.cookie, id, "resume")).statusCode).toBe(200);
    expect(await expiryOf(open)).toBe(start + 17 * DAY);
    expect(await expiryOf(during)).toBe(start + 5 * DAY);
  });

  it("resume leaves links that expired before the suspension alone", async () => {
    const o = await org();
    const id = await project(o.cookie, ["activate"]);
    const old = (await invite(o.cookie, await candidate(o.cookie), id)).json().id as string;
    const start = t.clock.now;
    await t.adminDb.update(invitations).set({ expiresAt: new Date(start - DAY) }).where(eq(invitations.id, old));
    // Another project's links are not touched either.
    const other = await project(o.cookie, ["activate"], "Other");
    const elsewhere = (await invite(o.cookie, await candidate(o.cookie), other)).json().id as string;

    expect((await act(o.cookie, id, "suspend")).statusCode).toBe(200);
    t.clock.now = start + 3 * DAY;
    expect((await act(o.cookie, id, "resume")).statusCode).toBe(200);
    expect(await expiryOf(old)).toBe(start - DAY);
    expect(await expiryOf(elsewhere)).toBe(start + 14 * DAY);
  });

  it("archived and deleted links are closed", async () => {
    const cases: Array<[ProjectStatus, Partial<typeof projects.$inferInsert>]> = [
      ["archived", {}],
      ["deleted", { deletedAt: new Date(t.clock.now), statusBeforeDelete: "archived" }],
      ["draft", {}],
      ["ready", {}],
    ];
    for (const [status, extra] of cases) {
      const s = await kit.setup();
      await setStatus(s.projectId, status, extra);
      expect((await kit.take(s.token)).json(), status).toMatchObject({ state: "closed", intro: null });
      const res = await kit.begin(s.token);
      expect(res.statusCode, status).toBe(409);
      expect(res.json(), status).toEqual(CLOSED);
    }
  });

  it("candidate invitation views and the candidates list skip deleted projects", async () => {
    const o = await org();
    const kept = await project(o.cookie, ["activate"], "Kept");
    const gone = await project(o.cookie, ["activate"], "Gone");
    const c = await candidate(o.cookie);
    expect((await invite(o.cookie, c, kept)).statusCode).toBe(201);
    const goneInvitation = (await invite(o.cookie, c, gone)).json().id as string;
    const names = (views: Array<{ projectName: string }>) => views.map((v) => v.projectName);
    expect(names((await call("GET", "/api/candidates", o.cookie)).json()[0].invitations)).toEqual(["Gone", "Kept"]);

    // A reviewed submission on the project that is then deleted.
    const [a] = await t.adminDb
      .insert(attempts)
      .values({
        workspaceId: o.workspaceId,
        invitationId: goneInvitation,
        seed: "s",
        drawn: supportFile,
        clock: { startedAt: t.clock.now, sectionIndex: 0, sectionStartedAt: t.clock.now, timeFactor: 1, sectionTimes: {}, timedOut: [], status: "submitted", submittedAt: t.clock.now } as never,
        fields: [],
        consentAt: new Date(t.clock.now),
        status: "submitted",
      })
      .returning();
    expect((await call("PUT", `/api/evaluations/${a!.id}/review`, o.cookie, { decision: "advance", note: "" })).statusCode).toBe(200);

    expect((await act(o.cookie, gone, "suspend")).statusCode).toBe(200);
    expect((await act(o.cookie, gone, "delete")).statusCode).toBe(200);
    expect(names((await call("GET", "/api/candidates", o.cookie)).json()[0].invitations)).toEqual(["Kept"]);
    const patched = await call("PATCH", `/api/candidates/${c}`, o.cookie, { name: "Bea Lane" });
    expect(names(patched.json().invitations)).toEqual(["Kept"]);
    expect((await call("DELETE", `/api/evaluations/${a!.id}/review`, o.cookie)).statusCode).toBe(404);
    expect((await call("GET", `/api/invitations/${goneInvitation}/link`, o.cookie)).statusCode).toBe(404);
    expect((await call("DELETE", `/api/invitations/${goneInvitation}`, o.cookie)).statusCode).toBe(404);
  });

  it("sweep purges projects deleted more than 30 days ago and keeps newer ones and the candidates", async () => {
    const o = await org();
    const old = await project(o.cookie, ["activate"], "Old");
    const recent = await project(o.cookie, ["activate"], "Recent");
    const c = await candidate(o.cookie);
    const oldInvitation = (await invite(o.cookie, c, old)).json().id as string;
    expect((await invite(o.cookie, c, recent)).statusCode).toBe(201);
    const start = t.clock.now;
    for (const id of [old, recent]) expect((await act(o.cookie, id, "suspend")).statusCode).toBe(200);
    expect((await act(o.cookie, old, "delete")).statusCode).toBe(200);
    t.clock.now = start + DAY;
    expect((await act(o.cookie, recent, "delete")).statusCode).toBe(200);

    t.clock.now = start + 30 * DAY + 1;
    // Earlier tests in this file deleted projects too: they are due as well.
    const due = (await t.adminDb.select().from(projects).where(eq(projects.status, "deleted"))).filter(
      (p) => p.deletedAt!.getTime() < t.clock.now - 30 * DAY,
    );
    expect(due.map((p) => p.id)).toContain(old);
    const log: JobLog = { info: () => {}, error: () => {} };
    const report = await runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
    expect(report.projectsPurged).toBe(due.length);
    expect(report.failed).toBe(0);
    const left = await t.adminDb.select().from(projects).where(eq(projects.workspaceId, o.workspaceId));
    expect(left.map((p) => p.name)).toEqual(["Recent"]);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.id, oldInvitation))).toHaveLength(0);
    expect(await t.adminDb.select().from(candidates).where(eq(candidates.id, c))).toHaveLength(1);
  });
});
