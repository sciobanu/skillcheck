import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { totpAt } from "../src/auth/totp.js";
import { memberships, users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const NOW = Date.UTC(2026, 11, 11, 12);
const STEP = 30_000;
const PASSWORD = "correct horse battery";
let t: Awaited<ReturnType<typeof testApp>>;

const call = (method: "GET" | "POST" | "PUT", url: string, cookie?: string, payload?: object) =>
  t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
const cookieOf = (res: { cookies: Array<{ name: string; value: string }> }) =>
  `sc_session=${res.cookies.find((c) => c.name === "sc_session")!.value}`;
const me = async (cookie: string) => (await call("GET", "/api/me", cookie)).json();
const signin = async (email: string) => cookieOf(await call("POST", "/api/auth/signin", undefined, { email, password: PASSWORD }));
const nextCode = (secret: string) => {
  t.clock.now += STEP;
  return totpAt(secret, t.clock.now);
};

async function signup(email: string, companyName: string, name: string) {
  const res = await call("POST", "/api/auth/signup", undefined, { companyName, name, email, password: PASSWORD, acceptDpa: true });
  const token = new URL(/https?:\/\/\S+/.exec(t.mailer.sent.filter((m) => m.to === email).at(-1)!.text)![0]).searchParams.get("token")!;
  expect((await call("POST", "/api/auth/verify", cookieOf(res), { token })).statusCode).toBe(200);
  return { cookie: cookieOf(res), workspaceId: res.json().workspaceId as string, userId: res.json().userId as string };
}

/** Sets up 2FA for the session's user; returns the secret and the backup codes. */
async function turnOn(cookie: string) {
  const setup = await call("POST", "/api/me/2fa/setup", cookie);
  expect(setup.statusCode).toBe(200);
  const secret = setup.json().secret as string;
  const on = await call("POST", "/api/me/2fa/enable", cookie, { code: nextCode(secret) });
  expect(on.statusCode).toBe(200);
  return { secret, backupCodes: on.json().backupCodes as string[] };
}

let maya: Awaited<ReturnType<typeof signup>>;
let lisa: Awaited<ReturnType<typeof signup>>;
let mayaSecret: string;
let mayaBackup: string[];

beforeAll(async () => {
  t = await testApp({ platformAdminEmails: ["ops@example.test"] });
  t.clock.now = NOW;
  maya = await signup("maya@northwind.example", "Northwind Hiring", "Maya Lind");
  lisa = await signup("lisa@northwind.example", "Lisa's Own Co", "Lisa Park");
  // Lisa is also a member of Northwind Hiring.
  await t.adminDb.insert(memberships).values({ workspaceId: maya.workspaceId, userId: lisa.userId, role: "member" });
});
afterAll(() => t.close());

it("any user turns 2FA on with a first code and gets ten backup codes, shown once", async () => {
  expect((await me(maya.cookie)).twoFactor).toEqual({ state: "ok", on: false, since: null, backupCodesLeft: 0, requiredBy: [] });
  ({ secret: mayaSecret, backupCodes: mayaBackup } = await turnOn(maya.cookie));
  expect(mayaBackup).toHaveLength(10);
  expect(mayaBackup[0]).toMatch(/^[a-z0-9]{4}-[a-z0-9]{4}$/);
  const [row] = await t.adminDb.select().from(users).where(eq(users.id, maya.userId));
  expect(row!.totpBackupCodes).toHaveLength(10);
  expect(row!.totpBackupCodes).not.toContain(mayaBackup[0]);
  expect((await me(maya.cookie)).twoFactor).toMatchObject({ state: "ok", on: true, backupCodesLeft: 10 });
  expect((await call("POST", "/api/me/2fa/setup", maya.cookie)).statusCode).toBe(409);
});

it("with 2FA on, the password alone opens nothing until the code", async () => {
  const s = await signin("maya@northwind.example");
  const closed = await call("GET", "/api/projects", s);
  expect(closed.statusCode).toBe(403);
  expect(closed.json()).toEqual({ error: "Enter the code from your authenticator app to finish signing in.", twoFactor: "code" });
  const pending = await me(s);
  expect(pending.twoFactor.state).toBe("code");
  expect(pending.workspaces).toEqual([]);

  expect((await call("POST", "/api/auth/2fa/verify", s, { code: "000000" })).statusCode).toBe(400);
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: nextCode(mayaSecret) })).statusCode).toBe(200);
  expect((await call("GET", "/api/projects", s)).statusCode).toBe(200);
  expect((await me(s)).twoFactor.state).toBe("ok");
  // A finished session can't run the step again.
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: nextCode(mayaSecret) })).statusCode).toBe(409);
});

it("a backup code finishes sign-in once", async () => {
  const s = await signin("maya@northwind.example");
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: mayaBackup[0]!.toUpperCase() })).statusCode).toBe(200);
  expect((await me(s)).twoFactor.backupCodesLeft).toBe(9);
  const again = await signin("maya@northwind.example");
  expect((await call("POST", "/api/auth/2fa/verify", again, { code: mayaBackup[0] })).statusCode).toBe(400);
  expect((await call("POST", "/api/auth/2fa/verify", again, { code: mayaBackup[1]!.replace("-", "") })).statusCode).toBe(200);
});

it("new backup codes need a current code and replace the old ones", async () => {
  expect((await call("POST", "/api/me/2fa/backup-codes", maya.cookie, { code: "000000" })).statusCode).toBe(400);
  const fresh = await call("POST", "/api/me/2fa/backup-codes", maya.cookie, { code: nextCode(mayaSecret) });
  expect(fresh.statusCode).toBe(200);
  const old = mayaBackup[2]!;
  mayaBackup = fresh.json().backupCodes;
  const s = await signin("maya@northwind.example");
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: old })).statusCode).toBe(400);
  await t.adminDb.update(users).set({ failedSignins: 0, signinLockedUntil: null }).where(eq(users.id, maya.userId));
});

it("an admin without 2FA can't require it; members can't change it at all", async () => {
  expect((await call("PUT", "/api/settings/two-factor", lisa.cookie, { required: true, code: "123456" })).statusCode).toBe(409);
  // Lisa's current organization is her own; in Northwind Hiring she is a member.
  const lisaInNorthwind = await signin("lisa@northwind.example");
  await call("POST", "/api/workspaces/current", lisaInNorthwind, { workspaceId: maya.workspaceId });
  expect((await call("GET", "/api/settings/two-factor", lisaInNorthwind)).statusCode).toBe(403);
  const members = (await call("GET", "/api/members", lisaInNorthwind)).json();
  expect(members[0]).not.toHaveProperty("twoFactor");
});

it("requiring 2FA needs the admin's code, emails the owners and admins, and blocks everyone without 2FA everywhere", async () => {
  const before = t.mailer.sent.length;
  expect((await call("PUT", "/api/settings/two-factor", maya.cookie, { required: true, code: "000000" })).statusCode).toBe(400);
  const on = await call("PUT", "/api/settings/two-factor", maya.cookie, { required: true, code: nextCode(mayaSecret) });
  expect(on.statusCode).toBe(200);
  expect(on.json()).toMatchObject({ required: true, byName: "Maya Lind" });
  expect(on.json().people).toEqual([
    { userId: maya.userId, name: "Maya Lind", role: "owner", on: true },
    { userId: lisa.userId, name: "Lisa Park", role: "member", on: false },
  ]);
  const mails = t.mailer.sent.slice(before);
  expect(mails.map((m) => m.to)).toEqual(["maya@northwind.example"]);
  expect(mails[0]!.subject).toBe("Northwind Hiring now requires two-step verification");

  const members = (await call("GET", "/api/members", maya.cookie)).json();
  expect(members.map((m: { twoFactor: boolean }) => m.twoFactor)).toEqual([true, false]);

  // Lisa can't use the app, not even in her own company; she can only set up 2FA or sign out.
  const blocked = await call("GET", "/api/projects", lisa.cookie);
  expect(blocked.statusCode).toBe(403);
  expect(blocked.json()).toMatchObject({ twoFactor: "setup" });
  expect((await call("POST", "/api/workspaces/current", lisa.cookie, { workspaceId: lisa.workspaceId })).statusCode).toBe(403);
  expect((await me(lisa.cookie)).twoFactor).toMatchObject({ state: "setup", on: false, requiredBy: ["Northwind Hiring"] });

  const { secret } = await turnOn(lisa.cookie);
  expect((await call("GET", "/api/projects", lisa.cookie)).statusCode).toBe(200);
  // While Northwind Hiring requires it, she can't turn it off.
  const off = await call("POST", "/api/me/2fa/disable", lisa.cookie, { code: nextCode(secret) });
  expect(off.statusCode).toBe(409);
  expect(off.json().error).toBe("Northwind Hiring requires two-step verification, so it stays on while you're a member there.");
});

it("stopping the requirement needs a code too; then 2FA can be turned off with a code", async () => {
  expect((await call("PUT", "/api/settings/two-factor", maya.cookie, { required: false, code: "000000" })).statusCode).toBe(400);
  const off = await call("PUT", "/api/settings/two-factor", maya.cookie, { required: false, code: nextCode(mayaSecret) });
  expect(off.json()).toMatchObject({ required: false, since: null, byName: null });
  expect((await call("POST", "/api/me/2fa/disable", maya.cookie, { code: "000000" })).statusCode).toBe(400);
  expect((await call("POST", "/api/me/2fa/disable", maya.cookie, { code: nextCode(mayaSecret) })).statusCode).toBe(204);
  expect((await me(maya.cookie)).twoFactor).toMatchObject({ on: false, backupCodesLeft: 0 });
  await t.adminDb.update(users).set({ failedSignins: 0, signinLockedUntil: null }).where(eq(users.id, maya.userId));
  // Signing in is back to the password only.
  expect((await call("GET", "/api/projects", await signin("maya@northwind.example"))).statusCode).toBe(200);
});

it("the operator resets a person's lost 2FA from the platform", async () => {
  const ops = await signup("ops@example.test", "Ops Co", "Ops");
  const { secret } = await turnOn(ops.cookie);
  const reset = await call("POST", `/api/platform/users/${lisa.userId}/reset-2fa`, ops.cookie);
  expect(reset.statusCode).toBe(200);
  expect(reset.json()).toMatchObject({ id: lisa.userId, twoFactor: false });
  expect((await call("POST", `/api/platform/users/${lisa.userId}/reset-2fa`, ops.cookie)).statusCode).toBe(409);
  // The operator's own sign-in code opened the platform: no second code there.
  const s = await signin("ops@example.test");
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: nextCode(secret) })).statusCode).toBe(200);
  expect((await call("GET", "/api/platform/companies", s)).statusCode).toBe(200);
});

it("the password doesn't reset wrong codes: guessing stays locked out", async () => {
  const kim = await signup("kim@example.test", "Kim Co", "Kim");
  const { secret } = await turnOn(kim.cookie);
  let s = await signin("kim@example.test");
  for (let i = 0; i < 6; i++) {
    expect((await call("POST", "/api/auth/2fa/verify", s, { code: "000000" })).statusCode).toBe(400);
    // Signing in again with the right password used to clear the count.
    if (i === 2) s = await signin("kim@example.test");
  }
  expect((await call("POST", "/api/auth/2fa/verify", s, { code: nextCode(secret) })).statusCode).toBe(429);
  expect((await call("POST", "/api/auth/signin", s, { email: "kim@example.test", password: PASSWORD })).statusCode).toBe(429);
});

it("turning 2FA on makes the person's other sessions wait for a code", async () => {
  const ben = await signup("ben@example.test", "Ben Co", "Ben");
  const other = await signin("ben@example.test");
  expect((await call("GET", "/api/projects", other)).statusCode).toBe(200);
  const { secret } = await turnOn(ben.cookie);
  expect((await call("GET", "/api/projects", ben.cookie)).statusCode).toBe(200);
  expect((await call("GET", "/api/projects", other)).json()).toMatchObject({ twoFactor: "code" });
  expect((await me(other)).twoFactor.requiredBy).toEqual([]);
  expect((await call("POST", "/api/auth/2fa/verify", other, { code: nextCode(secret) })).statusCode).toBe(200);
});
