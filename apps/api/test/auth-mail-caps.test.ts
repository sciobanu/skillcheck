import { afterAll, beforeAll, expect, it } from "vitest";
import { AUTH_MAIL_DAILY_CEILING } from "../src/auth/service.js";
import { authMailDays } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const NOW = Date.UTC(2026, 11, 12, 9);
const MINUTE = 60_000;
const PASSWORD = "correct horse battery";
let t: Awaited<ReturnType<typeof testApp>>;

beforeAll(async () => {
  t = await testApp({}, {}, { autoConfirm: false });
  t.clock.now = NOW;
});
afterAll(() => t.close());

const mailsTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).length;
async function signup(email: string) {
  const res = await t.app.inject({
    method: "POST",
    url: "/api/auth/signup",
    payload: { companyName: "Acme", name: "Ana", email, password: PASSWORD, acceptDpa: true },
  });
  return `sc_session=${res.cookies.find((c) => c.name === "sc_session")!.value}`;
}
const resend = (cookie: string) => t.app.inject({ method: "POST", url: "/api/auth/verify/resend", headers: { cookie } });
const reset = (email: string) => t.app.inject({ method: "POST", url: "/api/auth/password-reset/request", payload: { email } });

it("verification links: one a minute and five a day per account, counted in the database", async () => {
  t.clock.now = NOW;
  const cookie = await signup("verify-caps@example.test");
  expect(mailsTo("verify-caps@example.test")).toBe(1);

  const soon = await resend(cookie);
  expect(soon.statusCode).toBe(429);
  expect(soon.json()).toEqual({ error: "We just sent you a link. Wait a minute before asking for another." });

  for (let i = 0; i < 4; i++) {
    t.clock.now += MINUTE;
    expect((await resend(cookie)).statusCode).toBe(202);
  }
  expect(mailsTo("verify-caps@example.test")).toBe(5);
  t.clock.now += MINUTE;
  const daily = await resend(cookie);
  expect(daily.statusCode).toBe(429);
  expect(daily.json()).toEqual({ error: "You've asked for several links today. Try again tomorrow." });

  t.clock.now += 24 * 60 * MINUTE;
  expect((await resend(cookie)).statusCode).toBe(202);
  expect(mailsTo("verify-caps@example.test")).toBe(6);
});

it("reset links: one per 5 minutes per account; extra requests get the same answer and no mail", async () => {
  t.clock.now = NOW;
  await signup("reset-caps@example.test");
  for (let i = 0; i < 3; i++) expect((await reset("reset-caps@example.test")).statusCode).toBe(202);
  await new Promise((r) => setTimeout(r, 20));
  expect(mailsTo("reset-caps@example.test")).toBe(2); // the sign-up's verification and one reset
  t.clock.now += 5 * MINUTE;
  await reset("reset-caps@example.test");
  await new Promise((r) => setTimeout(r, 20));
  expect(mailsTo("reset-caps@example.test")).toBe(3);
});

it("past the daily ceiling for all sign-in emails, none are sent", async () => {
  t.clock.now = NOW + 3 * 24 * 60 * MINUTE;
  const day = new Date(t.clock.now).toISOString().slice(0, 10);
  const cookie = await signup("ceiling@example.test");
  await t.adminDb.insert(authMailDays).values({ day, sent: AUTH_MAIL_DAILY_CEILING }).onConflictDoUpdate({
    target: authMailDays.day,
    set: { sent: AUTH_MAIL_DAILY_CEILING },
  });
  t.clock.now += MINUTE;
  const res = await resend(cookie);
  expect(res.statusCode).toBe(429);
  expect(res.json()).toEqual({ error: "Emails are paused for today. Try again tomorrow." });
  await reset("ceiling@example.test");
  await new Promise((r) => setTimeout(r, 20));
  expect(mailsTo("ceiling@example.test")).toBe(1);
});
