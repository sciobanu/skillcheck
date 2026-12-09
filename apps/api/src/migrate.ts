// Production database migration entry point (a Cloud Run job): node dist/migrate.js
import { fileURLToPath } from "node:url";
import { buildDatabaseUrl } from "./config.js";
import { createDb } from "./db/client.js";
import { provisionDatabase } from "./db/provision.js";

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set`);
  return value;
}

try {
  const adminDb = createDb(
    buildDatabaseUrl({
      host: required("DB_HOST"),
      port: Number(process.env.DB_PORT ?? 5432),
      name: required("DB_NAME"),
      user: required("DB_ADMIN_USER"),
      password: required("DB_ADMIN_PASSWORD"),
    }),
  );
  try {
    await provisionDatabase(adminDb, required("DB_PASSWORD"), {
      migrationsFolder: fileURLToPath(new URL("./drizzle", import.meta.url)),
      rlsSqlPath: fileURLToPath(new URL("./rls.sql", import.meta.url)),
    });
    console.log("Database ready.");
  } finally {
    await adminDb.$client.end();
  }
} catch (err) {
  // Only the message: never a connection URL or password.
  console.error(`Migration failed: ${err instanceof Error ? err.message : "unknown error"}`);
  process.exit(1);
}
