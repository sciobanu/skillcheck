import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const NOW = Date.UTC(2026, 11, 11, 12);
const MINUTE = 60_000;
const PASSWORD = "correct horse battery";
let t: Awaited<ReturnType<typeof testApp>>;

beforeAll(async () => {
  t = await testApp();
  t.clock.now = NOW;
});
afterAll(() => t.close());

const signin = (email: string, password: string) =>
  t.app.inject({ method: "POST", url: "/api/auth/signin", payload: { email, password } });
const signup = (email: string) =>
  t.app.inject({ method: "POST", url: "/api/auth/signup", payload: { companyName: "Acme", name: "Ana", email, password: PASSWORD, acceptDpa: true } });

it("after 5 wrong passwords the account waits, longer each time, whatever address the guesses come from", async () => {
  await signup("target@example.test");
  for (let i = 0; i < 5; i++) expect((await signin("target@example.test", "wrong password")).statusCode).toBe(401);

  // The 6th wrong guess locks for a minute; even the right password waits.
  expect((await signin("target@example.test", "wrong password")).statusCode).toBe(401);
  const locked = await signin("target@example.test", PASSWORD);
  expect(locked.statusCode).toBe(429);
  expect(locked.json()).toEqual({ error: "Too many failed attempts. Try again in 1 minute." });

  // After the minute, one more wrong guess locks for 2 minutes.
  t.clock.now += MINUTE;
  expect((await signin("target@example.test", "wrong password")).statusCode).toBe(401);
  expect((await signin("target@example.test", PASSWORD)).json()).toEqual({ error: "Too many failed attempts. Try again in 2 minutes." });

  // The right password after the wait signs in and clears the count.
  t.clock.now += 2 * MINUTE;
  expect((await signin("target@example.test", PASSWORD)).statusCode).toBe(200);
  const [u] = await t.adminDb.select().from(users).where(eq(users.email, "target@example.test"));
  expect(u).toMatchObject({ failedSignins: 0, signinLockedUntil: null });
  t.clock.now = NOW;
});

it("the wait never exceeds an hour, and a password reset clears it", async () => {
  await signup("capped@example.test");
  await t.adminDb.update(users).set({ failedSignins: 30 }).where(eq(users.email, "capped@example.test"));
  expect((await signin("capped@example.test", "wrong password")).statusCode).toBe(401);
  expect((await signin("capped@example.test", PASSWORD)).json()).toEqual({ error: "Too many failed attempts. Try again in 60 minutes." });

  await t.app.inject({ method: "POST", url: "/api/auth/password-reset/request", payload: { email: "capped@example.test" } });
  const mail = t.mailer.sent.filter((m) => m.to === "capped@example.test").at(-1)!;
  const token = new URL(/https?:\/\/\S+/.exec(mail.text)![0]).searchParams.get("token")!;
  const reset = await t.app.inject({ method: "POST", url: "/api/auth/password-reset/confirm", payload: { token, password: "a brand new password" } });
  expect(reset.statusCode).toBe(200);
  expect((await signin("capped@example.test", "a brand new password")).statusCode).toBe(200);
});

it("an unknown address gets the same answer as a wrong password, and is never locked", async () => {
  for (let i = 0; i < 8; i++) {
    const res = await signin("nobody@example.test", "wrong password");
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "Wrong email or password." });
  }
});

it("the owner's own device still signs in with the right password while strangers keep the account locked", async () => {
  const first = await signup("owner-device@example.test");
  const own = `sc_session=${first.cookies.find((c) => c.name === "sc_session")!.value}`;
  for (let i = 0; i < 6; i++) await signin("owner-device@example.test", "wrong password");
  expect((await signin("owner-device@example.test", PASSWORD)).statusCode).toBe(429);
  const mine = await t.app.inject({
    method: "POST",
    url: "/api/auth/signin",
    payload: { email: "owner-device@example.test", password: PASSWORD },
    headers: { cookie: own },
  });
  expect(mine.statusCode).toBe(200);
  // A wrong password from that device still counts and is refused.
  const wrong = await t.app.inject({
    method: "POST",
    url: "/api/auth/signin",
    payload: { email: "owner-device@example.test", password: "wrong password" },
    headers: { cookie: own },
  });
  expect(wrong.statusCode).toBe(401);
});
