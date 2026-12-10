import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobLog } from "../src/attempts/notify.js";
import type { Mailer } from "../src/email/mailer.js";
import { attempts, memberships, users, workspaces } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import { testApp } from "./helpers/app.js";
import { takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const SUBJECT = "Bea Lane submitted Support";

describe("the sweep", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const { setup, begin } = takeKit(() => t);
  const errors: object[] = [];
  const log: JobLog = { info: () => {}, error: (fields) => errors.push(fields) };
  const sweep = () =>
    runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
  const row = async (id: string) => (await t.adminDb.select().from(attempts).where(eq(attempts.id, id)))[0]!;
  async function ownerEmail(workspaceId: string) {
    const [m] = await t.adminDb
      .select({ email: users.email })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId));
    return m!.email;
  }
  const mailsTo = (email: string) => t.mailer.sent.filter((m) => m.to === email && m.subject === SUBJECT);
  /** A started attempt; the clock only moves forward in this file, so every test starts from the current time. */
  async function started(status?: "blocked" | "deleted") {
    const s = await setup();
    const id = (await begin(s.token)).json().attemptId as string;
    if (status) await t.adminDb.update(workspaces).set({ status }).where(eq(workspaces.id, s.workspaceId));
    return { ...s, id, owner: await ownerEmail(s.workspaceId) };
  }

  it("the sweep submits attempts whose time ran out and emails their members", async () => {
    const s = await started();
    const start = t.clock.now;
    t.clock.now = start + 30 * MIN;
    const report = await sweep();
    expect(report).toMatchObject({ submitted: 1, notified: 1, deleted: 0 });
    expect(report.workspaces).toBeGreaterThanOrEqual(1);
    const stored = await row(s.id);
    expect(stored.status).toBe("submitted");
    expect(stored.clock).toMatchObject({ submittedAt: start + 6 * MIN, autoSubmitted: true });
    expect(stored.submissionNotifiedAt?.getTime()).toBe(t.clock.now);
    const mails = mailsTo(s.owner);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain("Bea Lane submitted the Support assessment when the time ran out. Score: ");
    expect(errors).toEqual([]);
  });

  it("the sweep doesn't email submissions older than a day", async () => {
    const s = await started();
    t.clock.now += 2 * DAY;
    expect(await sweep()).toMatchObject({ submitted: 1, notified: 0 });
    expect((await row(s.id)).status).toBe("submitted");
    expect((await row(s.id)).submissionNotifiedAt).toBeNull();
    expect(mailsTo(s.owner)).toHaveLength(0);
  });

  it("the sweep skips deleted workspaces and reaches blocked ones", async () => {
    const blocked = await started("blocked");
    const deleted = await started("deleted");
    t.clock.now += 30 * MIN;
    expect(await sweep()).toMatchObject({ submitted: 1, notified: 1 });
    expect((await row(blocked.id)).status).toBe("submitted");
    expect(mailsTo(blocked.owner)).toHaveLength(1);
    expect((await row(deleted.id)).status).toBe("in_progress");
    expect(mailsTo(deleted.owner)).toHaveLength(0);
  });

  it("a second sweep does nothing more", async () => {
    const s = await started();
    t.clock.now += 30 * MIN;
    expect(await sweep()).toMatchObject({ submitted: 1, notified: 1 });
    const sent = t.mailer.sent.length;
    t.clock.now += MIN;
    expect(await sweep()).toMatchObject({ submitted: 0, notified: 0, deleted: 0, projectsPurged: 0 });
    expect(t.mailer.sent).toHaveLength(sent);
    expect(mailsTo(s.owner)).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it("a submission email that failed for every member is retried by the next sweep", async () => {
    const s = await started();
    t.clock.now += 30 * MIN;
    const down: Mailer = {
      send: () => Promise.reject(Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" })),
    };
    const failed: object[] = [];
    const failing = await runSweep({
      db: t.db,
      mailer: down,
      appUrl: "http://localhost:5173",
      now: () => t.clock.now,
      log: { info: () => {}, error: (fields) => failed.push(fields) },
    });
    expect(failing).toMatchObject({ submitted: 1, notified: 0, failed: 0 });
    expect(failed).toEqual([{ code: "ECONNREFUSED", responseCode: undefined, workspaceId: s.workspaceId }]);
    expect((await row(s.id)).submissionNotifiedAt).toBeNull();

    t.clock.now += 60 * MIN;
    expect(await sweep()).toMatchObject({ submitted: 0, notified: 1 });
    expect(mailsTo(s.owner)).toHaveLength(1);
    expect((await row(s.id)).submissionNotifiedAt?.getTime()).toBe(t.clock.now);
  });
});
