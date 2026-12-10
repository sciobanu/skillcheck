import { afterAll, beforeAll, expect, it } from "vitest";
import { emailTokens, sessions, users } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import { testApp } from "./helpers/app.js";

const NOW = Date.UTC(2026, 11, 11, 12);
const log = { info: () => {}, error: () => {} };
let t: Awaited<ReturnType<typeof testApp>>;

beforeAll(async () => {
  t = await testApp();
  t.clock.now = NOW;
});
afterAll(() => t.close());

it("the sweep deletes expired sessions and email links that expired or were used; live ones stay", async () => {
  const [u] = await t.adminDb.insert(users).values({ name: "Ada", email: "cleanup@example.test", passwordHash: "x" }).returning();
  const at = (ms: number) => new Date(NOW + ms);
  await t.adminDb.insert(sessions).values([
    { id: "expired-session", userId: u!.id, expiresAt: at(-1000) },
    { id: "live-session", userId: u!.id, expiresAt: at(3_600_000) },
  ]);
  await t.adminDb.insert(emailTokens).values([
    { id: "expired-link", purpose: "verify", email: u!.email, userId: u!.id, expiresAt: at(-1000) },
    { id: "used-link", purpose: "reset", email: u!.email, userId: u!.id, expiresAt: at(3_600_000), usedAt: at(-5000) },
    { id: "live-link", purpose: "verify", email: u!.email, userId: u!.id, expiresAt: at(3_600_000) },
  ]);

  const report = await runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log });

  expect(report).toMatchObject({ sessionsPurged: 1, emailLinksPurged: 2 });
  expect((await t.adminDb.select({ id: sessions.id }).from(sessions)).map((s) => s.id)).toEqual(["live-session"]);
  expect((await t.adminDb.select({ id: emailTokens.id }).from(emailTokens)).map((s) => s.id)).toEqual(["live-link"]);
});
