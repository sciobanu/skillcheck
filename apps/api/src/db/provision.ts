import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "./client.js";

const sourcePaths = {
  migrationsFolder: fileURLToPath(new URL("../../drizzle", import.meta.url)),
  rlsSqlPath: fileURLToPath(new URL("./rls.sql", import.meta.url)),
};

/**
 * Brings a database to the current schema: migrations, then rls.sql, then the
 * skillcheck_app password. `adminDb` must connect as the database owner. Idempotent.
 * `paths` locate the migrations and rls.sql; the default is the source tree (the bundle passes its own).
 */
export async function provisionDatabase(
  adminDb: Db,
  appPassword: string,
  paths: { migrationsFolder: string; rlsSqlPath: string } = sourcePaths,
): Promise<void> {
  await migrate(adminDb, { migrationsFolder: paths.migrationsFolder });
  await adminDb.execute(sql.raw(readFileSync(paths.rlsSqlPath, "utf8")));
  // ALTER ROLE takes no bind parameters, so the password goes in as a quoted literal.
  const literal = `'${appPassword.replaceAll("'", "''")}'`;
  await adminDb.execute(sql.raw(`ALTER ROLE skillcheck_app PASSWORD ${literal}`));
}

/**
 * What a failure may print: a failed statement's text can hold a literal (the role password above), so a query error
 * is described by its database error code only.
 */
export function safeErrorText(err: unknown): string {
  if (!(err instanceof Error)) return "unknown error";
  if ("query" in err) {
    const code = (err as { cause?: { code?: unknown } }).cause?.code;
    return `a database statement failed (error ${typeof code === "string" ? code : "unknown"})`;
  }
  return err.message;
}
