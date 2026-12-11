import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { totpAt } from "../src/auth/totp.js";
import { users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const NOW = Date.UTC(2026, 11, 11, 12);
const STEP = 30_000;
const HOUR = 3_600_000;
const PASSWORD = "correct horse battery";
let t: Awaited<ReturnType<typeof testApp>>;
let ops: string;
let secret: string;

const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }) =>
  `sc_session=${res.cookies.find((c) => c.name === "sc_session")!.value}`;
const platformState = async (cookie: string) => (await call("GET", "/api/me", cookie)).json().platformMfa as string | null;

async function signup(email: string) {
  const res = await call("POST", "/api/auth/signup", undefined, { companyName: "Ops Co", name: "Ana", email, password: PASSWORD, acceptDpa: true });
  const token = new URL(/https?:\/\/\S+/.exec(t.mailer.sent.filter((m) => m.to === email).at(-1)!.text)![0]).searchParams.get("token")!;
  expect((await call("POST", "/api/auth/verify", cookieOf(res), { token })).statusCode).toBe(200);
  return cookieOf(res);
}

beforeAll(async () => {
  t = await testApp({ platformAdminEmails: ["ops@example.test"] });
  t.clock.now = NOW;
  ops = await signup("ops@example.test");
});
afterAll(() => t.close());

it("the platform stays closed until the operator sets up an authenticator and enters a code", async () => {
  const closed = await call("GET", "/api/platform/companies", ops);
  expect(closed.statusCode).toBe(403);
  expect(closed.json()).toEqual({ error: "Set up an authenticator app to use the platform.", mfa: "setup" });
  expect(await platformState(ops)).toBe("setup");

  const setup = await call("POST", "/api/platform/mfa/setup", ops);
  expect(setup.statusCode).toBe(200);
  secret = setup.json().secret;
  expect(setup.json().uri).toBe(`otpauth://totp/Vettora:ops%40example.test?secret=${secret}&issuer=Vettora&algorithm=SHA1&digits=6&period=30`);
  const [row] = await t.adminDb.select().from(users).where(eq(users.email, "ops@example.test"));
  expect(row!.totpSecret).not.toContain(secret);
  expect(row!.totpEnabledAt).toBeNull();

  const wrong = await call("POST", "/api/platform/mfa/verify", ops, { code: "000000" });
  expect(wrong.statusCode).toBe(400);
  expect(wrong.json()).toEqual({ error: "That code didn't match. Enter the newest code from your authenticator app." });

  expect((await call("POST", "/api/platform/mfa/verify", ops, { code: totpAt(secret, t.clock.now) })).statusCode).toBe(200);
  expect((await call("GET", "/api/platform/companies", ops)).statusCode).toBe(200);
  expect(await platformState(ops)).toBe("ok");
  // Once in use, the setup can't be redone from the app (a stolen session must not replace the authenticator).
  expect((await call("POST", "/api/platform/mfa/setup", ops)).statusCode).toBe(409);
});

it("another session needs its own code at sign-in, a code works once, and the platform asks again after 12 hours", async () => {
  const second = cookieOf(await call("POST", "/api/auth/signin", undefined, { email: "ops@example.test", password: PASSWORD }));
  // With the authenticator on, the password alone opens nothing (two-step verification at sign-in).
  const closed = await call("GET", "/api/platform/companies", second);
  expect(closed.json()).toMatchObject({ twoFactor: "code" });

  // The code the first session used is spent.
  expect((await call("POST", "/api/auth/2fa/verify", second, { code: totpAt(secret, t.clock.now) })).statusCode).toBe(400);
  t.clock.now += STEP;
  // The sign-in code also opens the platform.
  expect((await call("POST", "/api/auth/2fa/verify", second, { code: totpAt(secret, t.clock.now) })).statusCode).toBe(200);
  expect((await call("GET", "/api/platform/companies", second)).statusCode).toBe(200);

  t.clock.now += 12 * HOUR + 1;
  expect((await call("GET", "/api/platform/companies", second)).json()).toMatchObject({ mfa: "code" });
  // The rest of the app still works: only the platform asks again.
  expect((await call("GET", "/api/me", second)).statusCode).toBe(200);
});

it("wrong codes count toward the account's sign-in wait", async () => {
  t.clock.now += 5 * 60_000;
  for (let i = 0; i < 6; i++) expect((await call("POST", "/api/platform/mfa/verify", ops, { code: "000000" })).statusCode).toBe(400);
  const locked = await call("POST", "/api/platform/mfa/verify", ops, { code: totpAt(secret, t.clock.now) });
  expect(locked.statusCode).toBe(429);
  await t.adminDb.update(users).set({ failedSignins: 0, signinLockedUntil: null }).where(eq(users.email, "ops@example.test"));
});

it("only the operator can set up or enter a code", async () => {
  const plain = await signup("plain@example.test");
  expect((await call("POST", "/api/platform/mfa/setup", plain)).statusCode).toBe(403);
  expect((await call("POST", "/api/platform/mfa/verify", plain, { code: "123456" })).statusCode).toBe(403);
  expect(await platformState(plain)).toBeNull();
});
