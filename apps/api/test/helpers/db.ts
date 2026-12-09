import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "../../src/db/client.js";

const migrationsFolder = fileURLToPath(new URL("../../drizzle", import.meta.url));
const rlsSql = readFileSync(new URL("../../src/db/rls.sql", import.meta.url), "utf8");

// Local-only throwaway password for the container's skillcheck_app role.
const APP_PASSWORD = "test-only";

export async function startTestDb(): Promise<{ adminDb: Db; appDb: Db; stop(): Promise<void> }> {
  const container = await new PostgreSqlContainer("postgres:16").start();
  const adminUrl = container.getConnectionUri();
  const adminDb = createDb(adminUrl);
  await migrate(adminDb, { migrationsFolder });
  await adminDb.execute(sql.raw(rlsSql));
  await adminDb.execute(sql.raw(`ALTER ROLE skillcheck_app PASSWORD '${APP_PASSWORD}'`));

  const appUrl = new URL(adminUrl);
  appUrl.username = "skillcheck_app";
  appUrl.password = APP_PASSWORD;
  const appDb = createDb(appUrl.toString());

  return {
    adminDb,
    appDb,
    async stop() {
      await Promise.all([adminDb.$client.end(), appDb.$client.end()]);
      await container.stop();
    },
  };
}
