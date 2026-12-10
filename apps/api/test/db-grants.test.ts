import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startTestDb } from "./helpers/db.js";

let db: Awaited<ReturnType<typeof startTestDb>>;

beforeAll(async () => {
  db = await startTestDb();
});
afterAll(() => db.stop());

const refused = async (statement: ReturnType<typeof sql>) => {
  const err = await db.appDb.execute(statement).then(
    () => null,
    (e: { cause?: { code?: string } }) => e,
  );
  return err?.cause?.code ?? null;
};

it("the app's database role can't do what the app never does", async () => {
  // Accounts and companies are never deleted (a deleted one stays as a marked row); attempts go with their project.
  expect(await refused(sql`delete from users`)).toBe("42501");
  expect(await refused(sql`delete from workspaces`)).toBe("42501");
  expect(await refused(sql`delete from attempts`)).toBe("42501");
  // The platform log is append-only; the activity days are only ever added.
  expect(await refused(sql`update platform_events set detail = null`)).toBe("42501");
  expect(await refused(sql`update workspace_activity set day = day`)).toBe("42501");
  // What it does need still works.
  expect(await refused(sql`delete from sessions where false`)).toBeNull();
  expect(await refused(sql`update users set name = name where false`)).toBeNull();
});
