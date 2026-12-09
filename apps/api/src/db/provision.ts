import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "./client.js";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const rlsSql = readFileSync(new URL("./rls.sql", import.meta.url), "utf8");

/**
 * Brings a database to the current schema: migrations, then rls.sql, then the
 * skillcheck_app password. `adminDb` must connect as the database owner. Idempotent.
 */
export async function provisionDatabase(adminDb: Db, appPassword: string): Promise<void> {
  await migrate(adminDb, { migrationsFolder });
  await adminDb.execute(sql.raw(rlsSql));
  // ALTER ROLE takes no bind parameters, so the password goes in as a quoted literal.
  const literal = `'${appPassword.replaceAll("'", "''")}'`;
  await adminDb.execute(sql.raw(`ALTER ROLE skillcheck_app PASSWORD ${literal}`));
}
