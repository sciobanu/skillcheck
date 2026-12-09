// Local-dev database setup: pnpm --filter @skillcheck/api db:setup
import { createDb } from "./client.js";
import { provisionDatabase } from "./provision.js";

const adminUrl = process.env.DATABASE_ADMIN_URL;
const appUrl = process.env.DATABASE_URL;
if (!adminUrl || !appUrl) {
  throw new Error("DATABASE_ADMIN_URL and DATABASE_URL must be set (copy .env.example to .env)");
}

const adminDb = createDb(adminUrl);
try {
  await provisionDatabase(adminDb, decodeURIComponent(new URL(appUrl).password));
  console.log("Database ready.");
} finally {
  await adminDb.$client.end();
}
