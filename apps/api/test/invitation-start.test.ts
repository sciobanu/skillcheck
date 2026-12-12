import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projects, users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;

const PASSWORD = "correct horse battery";
const MIN = 60 * 1000;
const DAY = 24 * 3600 * 1000;
const FILE = {
  title: "Screening",
  totalTimeMinutes: 10,
  sections: [
    {
      id: "A",
      title: "Basics",
      questions: [{ id: "A1", title: "Pick one", type: "RADIO", options: ["x", "y"], correctAnswers: ["x"], points: 1 }],
    },
  ],
};

describe("invitation start: manual, set time, expiry and coordinator", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PUT", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  let n = 0;
  async function signup(company = "Acme Hiring") {
    const email = `start${++n}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, { companyName: company, name: "Ana Pop", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const cookie = `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
    const { workspaceId, userId } = res.json() as { workspaceId: string; userId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
    return { cookie, workspaceId, userId };
  }
  async function setup() {
    const s = await signup();
    const candidate = (await call("POST", "/api/candidates", s.cookie, { name: "Bea Lane", email: `bea${n}@example.test` })).json() as { id: string };
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId: s.workspaceId, name: "Backend screening", assessment: FILE, fileName: "q.json", status: "active" })
      .returning();
    return { ...s, candidateId: candidate.id, projectId: p!.id };
  }
  const invite = (s: Awaited<ReturnType<typeof setup>>, body: object = {}) =>
    call("POST", `/api/candidates/${s.candidateId}/invitations`, s.cookie, { projectId: s.projectId, ...body });
  const tokenOf = (text: string) => /\/a\/([A-Za-z0-9_-]{86,91})/.exec(text)![1]!;
  const lastToken = () => tokenOf(t.mailer.sent.at(-1)!.text);
  const take = async (token: string) => (await call("GET", `/api/take/${token}`)).json();
  const begin = (token: string) => call("POST", `/api/take/${token}/begin`, undefined, { fields: [], consent: true });

  it("a manual start waits until a member presses Start; the email says the team will tell them", async () => {
    const s = await setup();
    const res = await invite(s, { start: { mode: "manual" } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ state: "waiting", opensAt: null, expiresAt: t.clock.now + 14 * DAY });
    expect(t.mailer.sent.at(-1)!.text).toContain("The hiring team will tell you when you can begin.");

    const token = lastToken();
    const waiting = await take(token);
    expect(waiting).toMatchObject({ state: "waiting", opensAt: null, now: t.clock.now });
    // The instructions are shown while waiting.
    expect(waiting.intro.title).toBe("Screening");
    expect((await begin(token)).statusCode).toBe(409);

    t.clock.now += 10 * MIN;
    const started = await call("POST", `/api/invitations/${res.json().id}/start`, s.cookie);
    expect(started.statusCode).toBe(200);
    expect(started.json()).toMatchObject({ state: "invited", opensAt: t.clock.now });
    expect((await take(token)).state).toBe("available");
    expect((await begin(token)).statusCode).toBe(201);
    // Pressing Start again: it has started already.
    expect((await call("POST", `/api/invitations/${res.json().id}/start`, s.cookie)).statusCode).toBe(409);
  });

  it("a set time opens by itself; the link expires 14 days after it unless another date is picked", async () => {
    const s = await setup();
    expect((await invite(s, { start: { mode: "at", at: t.clock.now + 4 * MIN } })).statusCode).toBe(400);

    const at = t.clock.now + 2 * DAY;
    const res = await invite(s, { start: { mode: "at", at } });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ state: "scheduled", opensAt: at, expiresAt: at + 14 * DAY });
    expect(t.mailer.sent.at(-1)!.text).toMatch(/It opens on \d{1,2} \w+ \d{4} at \d{2}:\d{2} \(UTC\)\./);

    const token = lastToken();
    expect(await take(token)).toMatchObject({ state: "waiting", opensAt: at });
    expect((await begin(token)).statusCode).toBe(409);
    t.clock.now = at;
    expect((await take(token)).state).toBe("available");
    expect((await begin(token)).statusCode).toBe(201);
  });

  it("the expiry can be picked, but not before the opening", async () => {
    const s = await setup();
    const at = t.clock.now + DAY;
    expect((await invite(s, { start: { mode: "at", at }, expiresAt: at - MIN })).statusCode).toBe(400);
    expect((await invite(s, { start: { mode: "manual" }, expiresAt: t.clock.now - MIN })).statusCode).toBe(400);
    const res = await invite(s, { start: { mode: "at", at }, expiresAt: at + 3 * DAY });
    expect(res.json()).toMatchObject({ state: "scheduled", expiresAt: at + 3 * DAY });
  });

  it("the coordinator must be a member of the organization and is listed by name", async () => {
    const s = await setup();
    const other = await signup("Other Co");
    expect((await invite(s, { coordinatorId: other.userId })).statusCode).toBe(400);
    const res = await invite(s, { coordinatorId: s.userId });
    expect(res.statusCode).toBe(201);
    expect(res.json().coordinator).toEqual({ id: s.userId, name: "Ana Pop" });
    const list = (await call("GET", "/api/candidates", s.cookie)).json();
    expect(list[0].invitations[0].coordinator).toEqual({ id: s.userId, name: "Ana Pop" });
  });

  it("the start of an invitation that hasn't opened can be changed; an expiry it would pass moves with it", async () => {
    const s = await setup();
    const id = (await invite(s, { start: { mode: "manual" }, expiresAt: t.clock.now + 2 * DAY })).json().id as string;
    const at = t.clock.now + 5 * DAY;
    const moved = await call("PUT", `/api/invitations/${id}/start`, s.cookie, { mode: "at", at });
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ state: "scheduled", opensAt: at, expiresAt: at + 14 * DAY });

    const back = await call("PUT", `/api/invitations/${id}/start`, s.cookie, { mode: "manual" });
    expect(back.json()).toMatchObject({ state: "waiting", opensAt: null });

    const now = await call("PUT", `/api/invitations/${id}/start`, s.cookie, { mode: "now" });
    expect(now.json()).toMatchObject({ state: "invited", opensAt: t.clock.now });
    expect((await call("PUT", `/api/invitations/${id}/start`, s.cookie, { mode: "manual" })).statusCode).toBe(409);
  });

  it("an invitation opened at once is never waiting and can't be started again", async () => {
    const s = await setup();
    const res = await invite(s, { start: { mode: "now" } });
    expect(res.json()).toMatchObject({ state: "invited", opensAt: null });
    expect(t.mailer.sent.at(-1)!.text).not.toContain("It opens on");
    expect((await call("POST", `/api/invitations/${res.json().id}/start`, s.cookie)).statusCode).toBe(409);
  });

  it("a set time can come with a calendar invite: one hour from the start, named after the project", async () => {
    const s = await setup();
    const at = Date.UTC(2027, 0, 20, 8, 30);
    const res = await invite(s, { start: { mode: "at", at, calendarInvite: true } });
    expect(res.statusCode).toBe(201);
    const mail = t.mailer.sent.at(-1)!;
    const ics = mail.calendar!.ics;
    expect(ics).toContain("METHOD:REQUEST\r\n");
    expect(ics).toContain(`UID:invitation-${res.json().id}@localhost\r\n`);
    expect(ics).toContain("DTSTART:20270120T083000Z\r\n");
    expect(ics).toContain("DTEND:20270120T093000Z\r\n");
    expect(ics).toContain("SUMMARY:Backend screening\r\n");
    expect(ics.replace(/\r\n /g, "")).toContain(
      "DESCRIPTION:Acme Hiring assessment on Vettora. Open your personal link from the invitation email.\r\n",
    );
    expect(ics).toContain("ORGANIZER:mailto:no-reply@example.com\r\n");
    expect(ics.replace(/\r\n /g, "")).toContain(`ATTENDEE;RSVP=FALSE:mailto:${mail.to}\r\n`);
    // The personal link stays in the email only.
    expect(ics).not.toContain("/a/");
    expect(mail.text).toContain("/a/");
  });

  it("no calendar invite unless asked for with a set time; resend and a changed start send none", async () => {
    const s = await setup();
    const at = t.clock.now + 2 * DAY;
    expect((await invite(s, { start: { mode: "at", at, calendarInvite: false } })).statusCode).toBe(201);
    expect(t.mailer.sent.at(-1)!.calendar).toBeUndefined();

    const other = await setup();
    const res = await invite(other, { start: { mode: "at", at } });
    expect(res.statusCode).toBe(201);
    expect(t.mailer.sent.at(-1)!.calendar).toBeUndefined();

    const third = await setup();
    expect((await invite(third, { start: { mode: "manual", calendarInvite: true } })).statusCode).toBe(400);
    expect((await invite(third, { start: { mode: "now", calendarInvite: true } })).statusCode).toBe(400);

    const sent = t.mailer.sent.length;
    const id = res.json().id as string;
    const moved = await call("PUT", `/api/invitations/${id}/start`, other.cookie, { mode: "at", at: at + DAY });
    expect(moved.statusCode).toBe(200);
    expect(t.mailer.sent.length).toBe(sent);

    const fourth = await setup();
    const withEvent = await invite(fourth, { start: { mode: "at", at, calendarInvite: true } });
    expect(t.mailer.sent.at(-1)!.calendar).toBeDefined();
    expect((await call("POST", `/api/invitations/${withEvent.json().id}/resend`, fourth.cookie)).statusCode).toBe(200);
    expect(t.mailer.sent.at(-1)!.text).toContain("/a/");
    expect(t.mailer.sent.at(-1)!.calendar).toBeUndefined();
  });
});
