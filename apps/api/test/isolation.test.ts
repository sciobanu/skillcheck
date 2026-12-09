import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { memberships, projects, users, workspaces } from "../src/db/schema.js";
import { withContext, withUser, withWorkspace } from "../src/db/client.js";
import { rejectionText, startTestDb } from "./helpers/db.js";

type TestDb = Awaited<ReturnType<typeof startTestDb>>;

const RLS = /row-level security/;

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
      const delWs = await tx.delete(workspaces).where(eq(workspaces.id, wsB)).returning();
      expect(delWs).toHaveLength(0);
    });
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
        const delWs = await tx.delete(workspaces).where(eq(workspaces.id, wid)).returning();
        expect(delWs).toHaveLength(0);
      });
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
});
