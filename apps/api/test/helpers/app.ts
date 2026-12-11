import { buildApp, type AppDeps } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { MemoryMailer } from "../../src/email/mailer.js";
import { startTestDb } from "./db.js";

export const testConfig: Config = {
  databaseUrl: "postgres://skillcheck_app:test-only@localhost:5432/skillcheck",
  port: 3000,
  sessionSecret: "test-secret-test-secret-test-secret-00",
  keySecret: "test-key-secret-test-key-secret-test-00",
  appUrl: "http://localhost:5173",
  smtpUrl: "smtp://localhost:1025",
  mailFrom: "Vettora <no-reply@example.com>",
  authRateLimitPerMin: 1000,
  apiRateLimitPerMin: 1000,
  lookupRateLimitPerMin: 1000,
  inviteRateLimitPerHour: 1000,
  trustProxy: 0,
  platformAdminEmails: [],
};

/**
 * Builds the app against a throwaway Postgres container. Routes can still be
 * registered on `app` before the first request. Call `close()` in `afterAll`.
 */
export async function testApp(overrides: Partial<Config> = {}, deps: Partial<Pick<AppDeps, "logger" | "mailer">> = {}) {
  const testDb = await startTestDb();
  const mailer = new MemoryMailer();
  const clock = { now: Date.now() };
  const app = buildApp({
    db: testDb.appDb,
    config: { ...testConfig, ...overrides },
    now: () => clock.now,
    logger: deps.logger,
    mailer: deps.mailer ?? mailer,
  });
  return {
    app,
    mailer,
    db: testDb.appDb,
    adminDb: testDb.adminDb,
    clock,
    async close() {
      await app.close();
      await testDb.stop();
    },
  };
}
