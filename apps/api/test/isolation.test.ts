import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  attempts,
  candidates,
  invitations,
  memberInvitations,
  memberships,
  projects,
  reviews,
  usage,
  users,
  workspaceActivity,
  workspaces,
} from "../src/db/schema.js";
import { withContext, withPlatform, withUser, withWorkspace } from "../src/db/client.js";
import { rejectionText, startTestDb } from "./helpers/db.js";

type TestDb = Awaited<ReturnType<typeof startTestDb>>;

const RLS = /row-level security/;
const DENIED = /permission denied/;

describe("workspace isolation (RLS)", () => {
  let t: TestDb;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const userA = randomUUID();
  const userB = randomUUID();

  beforeAll(async () => {
    t = await startTestDb();
    await t.adminDb.insert(workspaces).values([
      { id: wsA, name: "A" },
      { id: wsB, name: "B" },
    ]);
    await t.adminDb.insert(users).values([
      { id: userA, name: "Ann", email: "ann@example.com", passwordHash: "x" },
      { id: userB, name: "Bob", email: "bob@example.com", passwordHash: "x" },
    ]);
    await t.adminDb.insert(memberships).values([
      { workspaceId: wsA, userId: userA, isOwner: true },
      { workspaceId: wsB, userId: userB, isOwner: true },
    ]);
  });

  afterAll(async () => {
    await t?.stop();
  });

  async function expectBUnchanged() {
    const ms = await t.adminDb
      .select()
      .from(memberships)
      .where(and(eq(memberships.workspaceId, wsB), eq(memberships.userId, userB)));
    expect(ms).toEqual([expect.objectContaining({ isOwner: true })]);
    const ws = await t.adminDb.select().from(workspaces).where(eq(workspaces.id, wsB));
    expect(ws).toEqual([expect.objectContaining({ name: "B" })]);
  }

  it("RLS hides other workspaces' rows", async () => {
    await withWorkspace(t.appDb, wsA, async (tx) => {
      const rows = await tx.select().from(memberships);
      expect(rows.map((r) => r.workspaceId)).toEqual([wsA]);
      const ws = await tx.select().from(workspaces);
      expect(ws.map((w) => w.id)).toEqual([wsA]);
    });
    expect(
      await rejectionText(
        withWorkspace(t.appDb, wsA, (tx) =>
          tx.insert(memberships).values({ workspaceId: wsB, userId: userA, isOwner: false }),
        ),
      ),
    ).toMatch(RLS);
    const outside = await t.appDb.select().from(memberships);
    expect(outside).toHaveLength(0);
  });

  it("a user context lists the user's own memberships and workspaces only", async () => {
    await withUser(t.appDb, userA, async (tx) => {
      const rows = await tx.select().from(memberships);
      expect(rows.map((r) => r.workspaceId)).toEqual([wsA]);
      const ws = await tx.select().from(workspaces);
      expect(ws.map((w) => w.id)).toEqual([wsA]);
    });
  });

  it("a user context cannot write memberships", async () => {
    expect(
      await rejectionText(
        withUser(t.appDb, userA, (tx) =>
          tx.insert(memberships).values({ workspaceId: wsA, userId: userB, isOwner: false }),
        ),
      ),
    ).toMatch(RLS);
  });

  it("workspace A's context cannot update or delete workspace B's rows", async () => {
    await withWorkspace(t.appDb, wsA, async (tx) => {
      const upd = await tx
        .update(memberships)
        .set({ isOwner: false })
        .where(eq(memberships.workspaceId, wsB))
        .returning();
      expect(upd).toHaveLength(0);
      const del = await tx.delete(memberships).where(eq(memberships.workspaceId, wsB)).returning();
      expect(del).toHaveLength(0);
      const updWs = await tx.update(workspaces).set({ name: "Hacked" }).where(eq(workspaces.id, wsB)).returning();
      expect(updWs).toHaveLength(0);
    });
    // The app's role can't delete a workspace at all.
    expect(await rejectionText(withWorkspace(t.appDb, wsA, (tx) => tx.delete(workspaces).where(eq(workspaces.id, wsB))))).toMatch(DENIED);
    await expectBUnchanged();
  });

  it("a user-only context cannot update or delete memberships or workspaces, even its own", async () => {
    for (const [uid, wid] of [
      [userA, wsB],
      [userB, wsB],
    ] as const) {
      await withUser(t.appDb, uid, async (tx) => {
        const upd = await tx.update(memberships).set({ isOwner: false }).where(eq(memberships.workspaceId, wid)).returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(memberships).where(eq(memberships.workspaceId, wid)).returning();
        expect(del).toHaveLength(0);
        const updWs = await tx.update(workspaces).set({ name: "Hacked" }).where(eq(workspaces.id, wid)).returning();
        expect(updWs).toHaveLength(0);
      });
      expect(await rejectionText(withUser(t.appDb, uid, (tx) => tx.delete(workspaces).where(eq(workspaces.id, wid))))).toMatch(DENIED);
    }
    await expectBUnchanged();
  });

  it("withContext sets both the workspace and the user", async () => {
    await withContext(t.appDb, { workspaceId: wsA, userId: userB }, async (tx) => {
      const rows = await tx.select().from(memberships);
      expect(rows.map((r) => r.workspaceId).sort()).toEqual([wsA, wsB].sort());
      const [s] = await tx.execute(
        sql`select current_setting('app.workspace_id', true) as w, current_setting('app.user_id', true) as u`,
      );
      expect(s).toEqual({ w: wsA, u: userB });
    });
  });

  it("a new workspace can be created inside its own context only", async () => {
    const id = randomUUID();
    await withWorkspace(t.appDb, id, async (tx) => {
      await tx.insert(workspaces).values({ id, name: "New" });
      await tx.insert(memberships).values({ workspaceId: id, userId: userA, isOwner: true });
    });
    expect(
      await rejectionText(
        withWorkspace(t.appDb, wsA, (tx) => tx.insert(workspaces).values({ id: randomUUID(), name: "Bad" })),
      ),
    ).toMatch(RLS);
  });

  describe("projects", () => {
    const projA = randomUUID();
    const projB = randomUUID();

    beforeAll(async () => {
      await t.adminDb.insert(projects).values([
        { id: projA, workspaceId: wsA, name: "PA" },
        { id: projB, workspaceId: wsB, name: "PB" },
      ]);
    });

    it("projects: a workspace context sees and writes only its own projects", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(projects);
        expect(rows.map((r) => r.id)).toEqual([projA]);
        const upd = await tx.update(projects).set({ name: "Hacked" }).where(eq(projects.id, projB)).returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(projects).where(eq(projects.id, projB)).returning();
        expect(del).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(projects).where(eq(projects.id, projB));
      expect(b).toEqual([expect.objectContaining({ name: "PB", workspaceId: wsB })]);
    });

    it("projects: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) => tx.insert(projects).values({ workspaceId: wsB, name: "Bad" })),
        ),
      ).toMatch(RLS);
    });

    it("projects: a user-only context sees no projects", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(projects)).toHaveLength(0);
      });
    });
  });

  describe("candidates", () => {
    const candA = randomUUID();
    const candB = randomUUID();

    beforeAll(async () => {
      await t.adminDb.insert(candidates).values([
        { id: candA, workspaceId: wsA, name: "CA", email: "ca@example.test" },
        { id: candB, workspaceId: wsB, name: "CB", email: "cb@example.test" },
      ]);
    });

    it("candidates: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(candidates);
        expect(rows.map((r) => r.id)).toEqual([candA]);
        const upd = await tx.update(candidates).set({ name: "Hacked" }).where(eq(candidates.id, candB)).returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(candidates).where(eq(candidates.id, candB)).returning();
        expect(del).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(candidates).where(eq(candidates.id, candB));
      expect(b).toEqual([expect.objectContaining({ name: "CB", workspaceId: wsB })]);
    });

    it("candidates: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) =>
            tx.insert(candidates).values({ workspaceId: wsB, name: "Bad", email: "bad@example.test" }),
          ),
        ),
      ).toMatch(RLS);
    });

    it("candidates: a user-only context sees no rows", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(candidates)).toHaveLength(0);
      });
    });

    it("candidates: the same email in another case is refused in one workspace and allowed in another", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) =>
            tx.insert(candidates).values({ workspaceId: wsA, name: "Dup", email: "CA@Example.test" }),
          ),
        ),
      ).toMatch(/candidates_workspace_email/);
      await withWorkspace(t.appDb, wsB, async (tx) => {
        const rows = await tx
          .insert(candidates)
          .values({ workspaceId: wsB, name: "Other", email: "CA@Example.test" })
          .returning();
        expect(rows).toHaveLength(1);
      });
    });
  });

  describe("invitations", () => {
    const projIA = randomUUID();
    const projIB = randomUUID();
    const candIA = randomUUID();
    const candIB = randomUUID();
    const invA = randomUUID();
    const invB = randomUUID();
    const expiresAt = new Date("2030-01-01T00:00:00Z");

    beforeAll(async () => {
      await t.adminDb.insert(projects).values([
        { id: projIA, workspaceId: wsA, name: "IPA" },
        { id: projIB, workspaceId: wsB, name: "IPB" },
      ]);
      await t.adminDb.insert(candidates).values([
        { id: candIA, workspaceId: wsA, name: "IA", email: "ia@example.test" },
        { id: candIB, workspaceId: wsB, name: "IB", email: "ib@example.test" },
      ]);
      await t.adminDb.insert(invitations).values([
        { id: invA, workspaceId: wsA, projectId: projIA, candidateId: candIA, expiresAt },
        { id: invB, workspaceId: wsB, projectId: projIB, candidateId: candIB, expiresAt },
      ]);
    });

    it("invitations: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(invitations);
        expect(rows.map((r) => r.id)).toEqual([invA]);
        const upd = await tx
          .update(invitations)
          .set({ sentAt: new Date() })
          .where(eq(invitations.id, invB))
          .returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(invitations).where(eq(invitations.id, invB)).returning();
        expect(del).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(invitations).where(eq(invitations.id, invB));
      expect(b).toEqual([expect.objectContaining({ workspaceId: wsB, sentAt: null })]);
    });

    it("invitations: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) =>
            tx.insert(invitations).values({ workspaceId: wsB, projectId: projIB, candidateId: candIB, expiresAt }),
          ),
        ),
      ).toMatch(RLS);
    });

    it("invitations: a user-only context sees no rows", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(invitations)).toHaveLength(0);
      });
    });

    it("invitations: deleting a project deletes its invitations", async () => {
      const proj = randomUUID();
      const inv = randomUUID();
      await t.adminDb.insert(projects).values({ id: proj, workspaceId: wsA, name: "Doomed" });
      await t.adminDb.insert(invitations).values({ id: inv, workspaceId: wsA, projectId: proj, candidateId: candIA, expiresAt });
      await withWorkspace(t.appDb, wsA, (tx) => tx.delete(projects).where(eq(projects.id, proj)));
      expect(await t.adminDb.select().from(invitations).where(eq(invitations.id, inv))).toHaveLength(0);
    });
  });

  describe("attempts", () => {
    const projTA = randomUUID();
    const projTB = randomUUID();
    const candTA = randomUUID();
    const candTB = randomUUID();
    const invTA = randomUUID();
    const invTB = randomUUID();
    const attA = randomUUID();
    const attB = randomUUID();
    const expiresAt = new Date("2030-01-01T00:00:00Z");
    const drawn = { title: "T" } as never;
    const clock = { status: "in_progress" } as never;
    const row = (workspaceId: string, invitationId: string, extra: Record<string, unknown> = {}) => ({
      workspaceId,
      invitationId,
      seed: "s",
      drawn,
      clock,
      consentAt: new Date("2030-01-01T00:00:00Z"),
      status: "in_progress" as const,
      ...extra,
    });

    beforeAll(async () => {
      await t.adminDb.insert(projects).values([
        { id: projTA, workspaceId: wsA, name: "TPA" },
        { id: projTB, workspaceId: wsB, name: "TPB" },
      ]);
      await t.adminDb.insert(candidates).values([
        { id: candTA, workspaceId: wsA, name: "TA", email: "ta@example.test" },
        { id: candTB, workspaceId: wsB, name: "TB", email: "tb@example.test" },
      ]);
      await t.adminDb.insert(invitations).values([
        { id: invTA, workspaceId: wsA, projectId: projTA, candidateId: candTA, expiresAt },
        { id: invTB, workspaceId: wsB, projectId: projTB, candidateId: candTB, expiresAt },
      ]);
      await t.adminDb.insert(attempts).values([
        { id: attA, ...row(wsA, invTA) },
        { id: attB, ...row(wsB, invTB) },
      ]);
    });

    it("attempts: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(attempts);
        expect(rows.map((r) => r.id)).toEqual([attA]);
        const upd = await tx.update(attempts).set({ seed: "x" }).where(eq(attempts.id, attB)).returning();
        expect(upd).toHaveLength(0);
      });
      // Attempts go only with their project: the app's role can't delete one.
      expect(await rejectionText(withWorkspace(t.appDb, wsA, (tx) => tx.delete(attempts).where(eq(attempts.id, attB))))).toMatch(DENIED);
      const b = await t.adminDb.select().from(attempts).where(eq(attempts.id, attB));
      expect(b).toEqual([expect.objectContaining({ workspaceId: wsB, seed: "s", answers: {}, events: [] })]);
    });

    it("attempts: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(withWorkspace(t.appDb, wsA, (tx) => tx.insert(attempts).values(row(wsB, invTB)))),
      ).toMatch(RLS);
    });

    it("attempts: a user-only context sees no rows", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(attempts)).toHaveLength(0);
      });
    });

    it("attempts: the platform setting does not open attempts", async () => {
      await withPlatform(t.appDb, async (tx) => {
        expect(await tx.select().from(attempts)).toHaveLength(0);
      });
    });

    it("attempts: only one in-progress attempt per invitation", async () => {
      expect(
        await rejectionText(withWorkspace(t.appDb, wsA, (tx) => tx.insert(attempts).values(row(wsA, invTA)))),
      ).toMatch(/attempts_one_active/);
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx
          .insert(attempts)
          .values(row(wsA, invTA, { status: "submitted" }))
          .returning();
        expect(rows).toHaveLength(1);
      });
    });

    it("attempts: deleting an invitation deletes its attempts", async () => {
      const proj = randomUUID();
      const inv = randomUUID();
      const att = randomUUID();
      await t.adminDb.insert(projects).values({ id: proj, workspaceId: wsA, name: "Doomed2" });
      await t.adminDb.insert(invitations).values({ id: inv, workspaceId: wsA, projectId: proj, candidateId: candTA, expiresAt });
      await t.adminDb.insert(attempts).values({ id: att, ...row(wsA, inv) });
      await withWorkspace(t.appDb, wsA, (tx) => tx.delete(invitations).where(eq(invitations.id, inv)));
      expect(await t.adminDb.select().from(attempts).where(eq(attempts.id, att))).toHaveLength(0);
    });
  });

  describe("reviews", () => {
    const projRA = randomUUID();
    const projRB = randomUUID();
    const candRA = randomUUID();
    const candRB = randomUUID();
    const invRA = randomUUID();
    const invRB = randomUUID();
    const attRA = randomUUID();
    const attRB = randomUUID();
    const expiresAt = new Date("2030-01-01T00:00:00Z");
    const decidedAt = new Date("2030-01-02T00:00:00Z");
    const attempt = (id: string, workspaceId: string, invitationId: string) => ({
      id,
      workspaceId,
      invitationId,
      seed: "s",
      drawn: { title: "T" } as never,
      clock: { status: "submitted" } as never,
      consentAt: expiresAt,
      status: "submitted" as const,
    });

    beforeAll(async () => {
      await t.adminDb.insert(projects).values([
        { id: projRA, workspaceId: wsA, name: "RPA" },
        { id: projRB, workspaceId: wsB, name: "RPB" },
      ]);
      await t.adminDb.insert(candidates).values([
        { id: candRA, workspaceId: wsA, name: "RA", email: "ra@example.test" },
        { id: candRB, workspaceId: wsB, name: "RB", email: "rb@example.test" },
      ]);
      await t.adminDb.insert(invitations).values([
        { id: invRA, workspaceId: wsA, projectId: projRA, candidateId: candRA, expiresAt },
        { id: invRB, workspaceId: wsB, projectId: projRB, candidateId: candRB, expiresAt },
      ]);
      await t.adminDb.insert(attempts).values([attempt(attRA, wsA, invRA), attempt(attRB, wsB, invRB)]);
      await t.adminDb.insert(reviews).values([
        { attemptId: attRA, workspaceId: wsA, decision: "advance", decidedBy: userA, decidedAt },
        { attemptId: attRB, workspaceId: wsB, decision: "hold", note: "B", decidedBy: userB, decidedAt },
      ]);
    });

    it("reviews: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(reviews);
        expect(rows.map((r) => r.attemptId)).toEqual([attRA]);
        const upd = await tx.update(reviews).set({ decision: "reject" }).where(eq(reviews.attemptId, attRB)).returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(reviews).where(eq(reviews.attemptId, attRB)).returning();
        expect(del).toHaveLength(0);
      });
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(reviews)).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(reviews).where(eq(reviews.attemptId, attRB));
      expect(b).toEqual([expect.objectContaining({ workspaceId: wsB, decision: "hold", note: "B" })]);
    });

    it("reviews: inserting a row for another workspace is refused", async () => {
      const att = randomUUID();
      await t.adminDb.insert(attempts).values(attempt(att, wsB, invRB));
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) =>
            tx.insert(reviews).values({ attemptId: att, workspaceId: wsB, decision: "advance", decidedBy: userA, decidedAt }),
          ),
        ),
      ).toMatch(RLS);
    });

    it("reviews: deleting an attempt deletes its review", async () => {
      await t.adminDb.delete(attempts).where(eq(attempts.id, attRA));
      expect(await t.adminDb.select().from(reviews).where(eq(reviews.attemptId, attRA))).toHaveLength(0);
    });
  });

  describe("usage", () => {
    beforeAll(async () => {
      await t.adminDb.insert(usage).values([
        { workspaceId: wsA, month: "2030-01" },
        { workspaceId: wsB, month: "2030-01" },
      ]);
    });

    it("usage: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(usage);
        expect(rows.map((r) => r.workspaceId)).toEqual([wsA]);
        const upd = await tx.update(usage).set({ started: 9 }).where(eq(usage.workspaceId, wsB)).returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(usage).where(eq(usage.workspaceId, wsB)).returning();
        expect(del).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(usage).where(eq(usage.workspaceId, wsB));
      expect(b).toEqual([expect.objectContaining({ started: 0, invitesSent: 0, capNotifiedAt: null })]);
    });

    it("usage: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) => tx.insert(usage).values({ workspaceId: wsB, month: "2030-02" })),
        ),
      ).toMatch(RLS);
    });

    it("usage: a user-only context sees no rows", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(usage)).toHaveLength(0);
      });
    });
  });

  describe("workspace_activity", () => {
    beforeAll(async () => {
      await t.adminDb.insert(workspaceActivity).values([
        { workspaceId: wsA, day: "2030-01-01" },
        { workspaceId: wsB, day: "2030-01-01" },
      ]);
    });

    it("workspace_activity: a workspace context sees only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(workspaceActivity);
        expect(rows.map((r) => r.workspaceId)).toEqual([wsA]);
      });
      expect(
        await rejectionText(withWorkspace(t.appDb, wsA, (tx) => tx.delete(workspaceActivity).where(eq(workspaceActivity.workspaceId, wsB)))),
      ).toMatch(DENIED);
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) => tx.insert(workspaceActivity).values({ workspaceId: wsB, day: "2030-01-02" })),
        ),
      ).toMatch(RLS);
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(workspaceActivity)).toHaveLength(0);
      });
      expect(await t.adminDb.select().from(workspaceActivity).where(eq(workspaceActivity.workspaceId, wsB))).toEqual([
        { workspaceId: wsB, day: "2030-01-01" },
      ]);
    });

    it("workspace_activity: the platform setting reads but can't write", async () => {
      await withPlatform(t.appDb, async (tx) => {
        const rows = await tx.select().from(workspaceActivity);
        expect(rows.map((r) => r.workspaceId).sort()).toEqual([wsA, wsB].sort());
      });
      expect(await rejectionText(withPlatform(t.appDb, (tx) => tx.delete(workspaceActivity)))).toMatch(DENIED);
      expect(
        await rejectionText(
          withPlatform(t.appDb, (tx) => tx.insert(workspaceActivity).values({ workspaceId: wsA, day: "2030-01-03" })),
        ),
      ).toMatch(RLS);
      expect(await t.adminDb.select().from(workspaceActivity)).toHaveLength(2);
    });
  });

  describe("member_invitations", () => {
    const miA = randomUUID();
    const miB = randomUUID();
    const expiresAt = new Date("2030-01-01T00:00:00Z");
    const row = (workspaceId: string, invitedBy: string, email: string) => ({
      workspaceId,
      email,
      role: "member",
      invitedBy,
      expiresAt,
    });

    beforeAll(async () => {
      await t.adminDb.insert(memberInvitations).values([
        { id: miA, ...row(wsA, userA, "mia@example.test") },
        { id: miB, ...row(wsB, userB, "mib@example.test") },
      ]);
    });

    it("member_invitations: row-level security is forced after provisioning", async () => {
      const [r] = await t.adminDb.execute<{ enabled: boolean; forced: boolean }>(
        sql`select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class where relname = 'member_invitations'`,
      );
      expect(r).toEqual({ enabled: true, forced: true });
    });

    it("member_invitations: a workspace context sees and writes only its own rows", async () => {
      await withWorkspace(t.appDb, wsA, async (tx) => {
        const rows = await tx.select().from(memberInvitations);
        expect(rows.map((r) => r.id)).toEqual([miA]);
        const upd = await tx
          .update(memberInvitations)
          .set({ revokedAt: new Date() })
          .where(eq(memberInvitations.id, miB))
          .returning();
        expect(upd).toHaveLength(0);
        const del = await tx.delete(memberInvitations).where(eq(memberInvitations.id, miB)).returning();
        expect(del).toHaveLength(0);
      });
      const b = await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.id, miB));
      expect(b).toEqual([expect.objectContaining({ workspaceId: wsB, revokedAt: null })]);
    });

    it("member_invitations: inserting a row for another workspace is refused", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) => tx.insert(memberInvitations).values(row(wsB, userA, "x@example.test"))),
        ),
      ).toMatch(RLS);
    });

    it("member_invitations: user-only and platform contexts see no rows", async () => {
      await withUser(t.appDb, userA, async (tx) => {
        expect(await tx.select().from(memberInvitations)).toHaveLength(0);
      });
      await withPlatform(t.appDb, async (tx) => {
        expect(await tx.select().from(memberInvitations)).toHaveLength(0);
      });
    });

    it("member_invitations: one open invitation per address and workspace", async () => {
      expect(
        await rejectionText(
          withWorkspace(t.appDb, wsA, (tx) => tx.insert(memberInvitations).values(row(wsA, userA, "MIA@example.test"))),
        ),
      ).toMatch(/member_invitations_open_email/);
      // Once the first is cancelled the address can be invited again.
      await withWorkspace(t.appDb, wsA, async (tx) => {
        await tx.update(memberInvitations).set({ revokedAt: new Date() }).where(eq(memberInvitations.id, miA));
        expect(await tx.insert(memberInvitations).values(row(wsA, userA, "mia@example.test")).returning()).toHaveLength(1);
      });
    });
  });
});
