import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { memberships, users, workspaces } from "../src/db/schema.js";
import { withContext, withUser, withWorkspace } from "../src/db/client.js";
import { startTestDb } from "./helpers/db.js";

type TestDb = Awaited<ReturnType<typeof startTestDb>>;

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
  }, 120_000);

  afterAll(async () => {
    await t?.stop();
  });

  it("RLS hides other workspaces' rows", async () => {
    await withWorkspace(t.appDb, wsA, async (tx) => {
      const rows = await tx.select().from(memberships);
      expect(rows.map((r) => r.workspaceId)).toEqual([wsA]);
      const ws = await tx.select().from(workspaces);
      expect(ws.map((w) => w.id)).toEqual([wsA]);
    });
    await expect(
      withWorkspace(t.appDb, wsA, (tx) =>
        tx.insert(memberships).values({ workspaceId: wsB, userId: userA, isOwner: false }),
      ),
    ).rejects.toThrow();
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
    await expect(
      withUser(t.appDb, userA, (tx) =>
        tx.insert(memberships).values({ workspaceId: wsA, userId: userB, isOwner: false }),
      ),
    ).rejects.toThrow();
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
    await expect(
      withWorkspace(t.appDb, wsA, (tx) =>
        tx.insert(workspaces).values({ id: randomUUID(), name: "Bad" }),
      ),
    ).rejects.toThrow();
  });
});
