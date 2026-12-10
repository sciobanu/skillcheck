import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notifySubmission, type JobLog } from "../src/attempts/notify.js";
import { attempts, memberships, users } from "../src/db/schema.js";
import { MemoryMailer, type Mail, type Mailer } from "../src/email/mailer.js";
import { testApp } from "./helpers/app.js";
import { takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const MIN = 60_000;
const SUBJECT = "Bea Lane submitted Support";

/** Captures log entries, for checking what a failure logs. */
function memoryLog() {
  const entries: { level: "info" | "error"; fields: object; message: string }[] = [];
  const log: JobLog = {
    info: (fields, message) => entries.push({ level: "info", fields, message }),
    error: (fields, message) => entries.push({ level: "error", fields, message }),
  };
  return { log, entries };
}

describe("submission emails", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const { setup, begin } = takeKit(() => t);
  const call = (token: string, path: string, payload?: object) =>
    t.app.inject({ method: path === "attempt" ? "GET" : "POST", url: `/api/take/${token}/${path}`, payload });
  const row = async (id: string) => (await t.adminDb.select().from(attempts).where(eq(attempts.id, id)))[0]!;
  const submissionMails = (to: string[]) => t.mailer.sent.filter((m) => m.subject === SUBJECT && to.includes(m.to));

  let n = 0;
  /** Adds a plain member to the workspace; returns their email. */
  async function addMember(workspaceId: string, notifySubmissions = true) {
    const email = `member${++n}@example.test`;
    const [u] = await t.adminDb.insert(users).values({ name: "Mo", email, passwordHash: "x" }).returning();
    await t.adminDb.insert(memberships).values({ workspaceId, userId: u!.id, notifySubmissions });
    return email;
  }
  async function emailsOf(workspaceId: string) {
    const rows = await t.adminDb
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.notifySubmissions, true)));
    return rows.map((r) => r.email);
  }
  /** A started attempt with the workspace's owner and one more member. */
  async function started() {
    const s = await setup();
    await addMember(s.workspaceId);
    const id = (await begin(s.token)).json().attemptId as string;
    return { ...s, id };
  }
  /** An attempt submitted by time (read after its deadline), so nobody was emailed yet. */
  async function timedOut() {
    const s = await started();
    const start = t.clock.now;
    t.clock.now = start + 7 * MIN;
    expect((await call(s.token, "attempt")).json().status).toBe("submitted");
    t.clock.now = start;
    return s;
  }
  const deps = (mailer: Mailer, log: JobLog = memoryLog().log) => ({
    db: t.db,
    mailer,
    appUrl: "http://localhost:5173",
    now: () => t.clock.now,
    log,
  });

  it("submitting emails every member once, without answers", async () => {
    const s = await started();
    const drawn = (await row(s.id)).drawn;
    expect((await call(s.token, "next", { sectionIndex: 0 })).statusCode).toBe(200);
    expect((await call(s.token, "submit", { sectionIndex: 1 })).json().status).toBe("submitted");

    const members = await emailsOf(s.workspaceId);
    expect(members).toHaveLength(2);
    const mails = submissionMails(members);
    expect(mails.map((m) => m.to).sort()).toEqual([...members].sort());
    const stored = await row(s.id);
    expect(stored.submissionNotifiedAt?.getTime()).toBe(t.clock.now);
    const { total, max } = stored.score!;
    for (const m of mails) {
      expect(m.text).toBe(
        `Bea Lane submitted the Support assessment. Score: ${total} / ${max}.\n\n` +
          `Open the result: http://localhost:5173/app/evaluations/${s.id}\n\n` +
          "You get this email as a member of Acme Hiring. You can switch these emails off in Settings.",
      );
      for (const q of drawn.sections.flatMap((sec) => sec.questions)) {
        expect(m.html).not.toContain(q.title.split("\n")[0]);
        for (const a of q.correctAnswers.filter((x) => x.length > 9)) expect(m.html).not.toContain(a);
      }
    }
    // Submitting again changes nothing and sends nothing more.
    await call(s.token, "submit", { sectionIndex: 1 });
    expect(submissionMails(members)).toHaveLength(2);
  });

  it("a member who switched it off gets no email", async () => {
    const s = await started();
    const quiet = await addMember(s.workspaceId, false);
    await call(s.token, "next", { sectionIndex: 0 });
    await call(s.token, "submit", { sectionIndex: 1 });
    expect(submissionMails(await emailsOf(s.workspaceId))).toHaveLength(2);
    expect(submissionMails([quiet])).toHaveLength(0);
  });

  it("a submission notified twice sends once", async () => {
    const s = await timedOut();
    const members = await emailsOf(s.workspaceId);
    expect(submissionMails(members)).toHaveLength(0);
    const mailer = new MemoryMailer();
    const sent = await Promise.all([
      notifySubmission(deps(mailer), s.workspaceId, s.id),
      notifySubmission(deps(mailer), s.workspaceId, s.id),
    ]);
    expect(sent.sort()).toEqual([0, 2]);
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([...members].sort());
    expect(mailer.sent[0]!.text).toContain("when the time ran out");
    expect(await notifySubmission(deps(mailer), s.workspaceId, s.id)).toBe(0);
  });

  it("one failed email doesn't stop the others", async () => {
    const s = await timedOut();
    const third = await addMember(s.workspaceId);
    const members = await emailsOf(s.workspaceId);
    const failing = members.find((m) => m !== third)!;
    const delivered: Mail[] = [];
    const mailer: Mailer = {
      async send(m) {
        if (m.to === failing) throw Object.assign(new Error(`rejected ${m.to}`), { code: "EENVELOPE", responseCode: 550 });
        delivered.push(m);
      },
    };
    const { log, entries } = memoryLog();
    expect(await notifySubmission(deps(mailer, log), s.workspaceId, s.id)).toBe(2);
    expect(delivered.map((m) => m.to).sort()).toEqual(members.filter((m) => m !== failing).sort());
    const errors = entries.filter((e) => e.level === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]!.fields).toEqual({ code: "EENVELOPE", responseCode: 550, workspaceId: s.workspaceId });
    expect(JSON.stringify(entries)).not.toContain(failing);
  });
});
