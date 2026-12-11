import { buildApp, type AppDeps } from "../../src/app.js";
import type { Config } from "../../src/config.js";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { memberships, users } from "../../src/db/schema.js";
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
export async function testApp(
  overrides: Partial<Config> = {},
  deps: Partial<Pick<AppDeps, "logger" | "mailer">> = {},
  /** Accounts made by sign-up or by joining are confirmed at once, as if the link was opened (the app refuses almost
   * everything before that). `false` for the tests about unconfirmed accounts. */
  { autoConfirm = true }: { autoConfirm?: boolean } = {},
) {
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
  if (autoConfirm) {
    app.addHook("onSend", async (req, reply, payload) => {
      const url = req.routeOptions.url;
      if (req.method !== "POST" || reply.statusCode >= 300 || (url !== "/api/auth/signup" && url !== "/api/members/accept")) return payload;
      const confirmed = new Date(clock.now);
      if (url === "/api/auth/signup") {
        const email = (req.body as { email: string }).email.trim().toLowerCase();
        await testDb.adminDb.update(users).set({ emailVerifiedAt: confirmed }).where(and(eq(users.email, email), isNull(users.emailVerifiedAt)));
      } else {
        const { workspaceId } = JSON.parse(String(payload)) as { workspaceId: string };
        const joined = testDb.adminDb.select({ id: memberships.userId }).from(memberships).where(eq(memberships.workspaceId, workspaceId));
        await testDb.adminDb.update(users).set({ emailVerifiedAt: confirmed }).where(and(inArray(users.id, joined), isNull(users.emailVerifiedAt)));
      }
      return payload;
    });
  }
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
