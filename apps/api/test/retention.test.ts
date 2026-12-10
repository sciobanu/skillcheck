import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { JobLog } from "../src/attempts/notify.js";
import { deleteExpiredCandidates } from "../src/candidates/retention.js";
import { withWorkspace } from "../src/db/client.js";
import { attempts, candidates, invitations, reviews, users, workspaces } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import { testApp } from "./helpers/app.js";
import { takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const DAY = 24 * 60 * 60 * 1000;
const at = (iso: string) => new Date(iso);

describe("retention", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const { setup, invite, begin } = takeKit(() => t);
  const expire = (workspaceId: string, now: Date) =>
    withWorkspace(t.db, workspaceId, (tx) => deleteExpiredCandidates(tx, workspaceId, now.getTime()));
  const candidateOf = async (invitationId: string) =>
    (await t.adminDb.select().from(invitations).where(eq(invitations.id, invitationId)))[0]!.candidateId;
  const exists = async (candidateId: string) =>
    (await t.adminDb.select().from(candidates).where(eq(candidates.id, candidateId))).length === 1;
  /** Dates the candidate and its invitation; `sentAt` null means never sent. */
  async function date(invitationId: string, created: Date, sentAt: Date | null = null) {
    const candidateId = await candidateOf(invitationId);
    await t.adminDb.update(candidates).set({ createdAt: created }).where(eq(candidates.id, candidateId));
    await t.adminDb.update(invitations).set({ createdAt: created, sentAt }).where(eq(invitations.id, invitationId));
    return candidateId;
  }
  /** Begins an attempt on the invitation and, with `submittedAt`, marks it submitted then. */
  async function attempt(token: string, submittedAt?: Date) {
    const id = (await begin(token)).json().attemptId as string;
    if (submittedAt) {
      const [a] = await t.adminDb.select().from(attempts).where(eq(attempts.id, id));
      await t.adminDb
        .update(attempts)
        .set({ status: "submitted", clock: { ...a!.clock, status: "submitted", submittedAt: submittedAt.getTime() } })
        .where(eq(attempts.id, id));
    }
    return id;
  }

  it("a candidate quiet for longer than the retention is deleted with everything", async () => {
    const s = await setup();
    const candidateId = await date(s.invitationId, at("2026-01-10T00:00:00Z"), at("2026-01-11T00:00:00Z"));
    const attemptId = await attempt(s.token, at("2026-01-31T12:00:00Z"));
    const [owner] = await t.adminDb.select().from(users).limit(1);
    await t.adminDb.insert(reviews).values({
      attemptId,
      workspaceId: s.workspaceId,
      decision: "advance",
      decidedBy: owner!.id,
      decidedAt: at("2026-02-01T00:00:00Z"),
    });

    // Six calendar months after the last submission: not yet, then deleted.
    expect(await expire(s.workspaceId, at("2026-07-31T11:59:00Z"))).toBe(0);
    expect(await exists(candidateId)).toBe(true);
    expect(await expire(s.workspaceId, at("2026-07-31T12:01:00Z"))).toBe(1);
    expect(await exists(candidateId)).toBe(false);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.id, s.invitationId))).toEqual([]);
    expect(await t.adminDb.select().from(attempts).where(eq(attempts.id, attemptId))).toEqual([]);
    expect(await t.adminDb.select().from(reviews).where(eq(reviews.attemptId, attemptId))).toEqual([]);
  });

  it("a candidate with recent activity is kept", async () => {
    const s = await setup();
    const sent = await date(s.invitationId, at("2025-01-01T00:00:00Z"), at("2026-05-01T00:00:00Z"));
    const old = await date(
      (await invite(s.workspaceId, s.projectId)).invitationId,
      at("2025-01-01T00:00:00Z"),
      at("2025-02-01T00:00:00Z"),
    );
    const late = await invite(s.workspaceId, s.projectId);
    await date(late.invitationId, at("2025-01-01T00:00:00Z"));
    await attempt(late.token, at("2026-06-01T00:00:00Z"));
    const recentInvitation = await invite(s.workspaceId, s.projectId);
    const created = await date(recentInvitation.invitationId, at("2025-01-01T00:00:00Z"));
    await t.adminDb
      .update(invitations)
      .set({ createdAt: at("2026-04-01T00:00:00Z") })
      .where(eq(invitations.id, recentInvitation.invitationId));

    expect(await expire(s.workspaceId, at("2026-09-15T00:00:00Z"))).toBe(1);
    expect(await exists(sent)).toBe(true);
    expect(await exists(old)).toBe(false);
    expect(await exists(await candidateOf(late.invitationId))).toBe(true);
    expect(await exists(created)).toBe(true);
  });

  it("retention never deletes a candidate in progress and is idempotent", async () => {
    const s = await setup();
    const inProgress = await date(s.invitationId, at("2025-01-01T00:00:00Z"), at("2025-01-01T00:00:00Z"));
    await attempt(s.token);
    // Invited but never started.
    const never = await date((await invite(s.workspaceId, s.projectId)).invitationId, at("2025-01-01T00:00:00Z"));

    const now = at("2027-01-01T00:00:00Z");
    expect(await expire(s.workspaceId, now)).toBe(1);
    expect(await exists(never)).toBe(false);
    expect(await exists(inProgress)).toBe(true);
    expect(await expire(s.workspaceId, now)).toBe(0);
    expect(await exists(inProgress)).toBe(true);
  });

  it("each workspace uses its own months", async () => {
    const short = await setup();
    const long = await setup();
    await t.adminDb.update(workspaces).set({ retentionMonths: 1 }).where(eq(workspaces.id, short.workspaceId));
    await t.adminDb.update(workspaces).set({ retentionMonths: 12 }).where(eq(workspaces.id, long.workspaceId));
    const a = await date(short.invitationId, at("2026-01-01T00:00:00Z"));
    const b = await date(long.invitationId, at("2026-01-01T00:00:00Z"));

    const now = at("2026-03-01T00:00:00Z");
    expect(await expire(short.workspaceId, now)).toBe(1);
    expect(await expire(long.workspaceId, now)).toBe(0);
    // One workspace's run never reaches another's candidates.
    expect(await exists(a)).toBe(false);
    expect(await exists(b)).toBe(true);
  });

  it("the sweep reports deleted candidates", async () => {
    const log: JobLog = { info: () => {}, error: () => {} };
    const sweep = () =>
      runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });
    // Settle what earlier tests left at the current time.
    await sweep();
    const s = await setup();
    const extra = await invite(s.workspaceId, s.projectId);
    const quiet = new Date(t.clock.now - 7 * 31 * DAY);
    const ids = [await date(s.invitationId, quiet, quiet), await date(extra.invitationId, quiet)];

    const report = await sweep();
    expect(report).toMatchObject({ deleted: 2, failed: 0 });
    expect(await t.adminDb.select().from(candidates).where(inArray(candidates.id, ids))).toEqual([]);
    expect(await sweep()).toMatchObject({ deleted: 0 });
  });
});
