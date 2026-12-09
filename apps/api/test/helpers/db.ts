import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb, type Db } from "../../src/db/client.js";
import { provisionDatabase } from "../../src/db/provision.js";

// Local-only throwaway password for the container's skillcheck_app role.
const APP_PASSWORD = "test-only";

export async function startTestDb(): Promise<{ adminDb: Db; appDb: Db; stop(): Promise<void> }> {
  const container = await new PostgreSqlContainer("postgres:16").start();
  const adminUrl = container.getConnectionUri();
  const adminDb = createDb(adminUrl);
  await provisionDatabase(adminDb, APP_PASSWORD);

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
