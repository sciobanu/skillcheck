import { totpAt } from "../../src/auth/totp.js";
import { sessions } from "../../src/db/schema.js";
import type { testApp } from "./app.js";

type T = Awaited<ReturnType<typeof testApp>>;

/** Sets up the operator's authenticator and enters a code, so this session may use the platform. Returns the secret. */
export async function unlockPlatform(t: T, cookie: string): Promise<string> {
  const setup = await t.app.inject({ method: "POST", url: "/api/platform/mfa/setup", headers: { cookie } });
  if (setup.statusCode !== 200) throw new Error(`mfa setup: ${setup.statusCode} ${setup.body}`);
  const { secret } = setup.json() as { secret: string };
  const res = await t.app.inject({
    method: "POST",
    url: "/api/platform/mfa/verify",
    headers: { cookie },
    payload: { code: totpAt(secret, t.clock.now) },
  });
  if (res.statusCode !== 200) throw new Error(`mfa verify: ${res.statusCode} ${res.body}`);
  return secret;
}

/** For tests that move the clock days ahead: every session counts as having entered a code just now. */
export async function keepPlatformOpen(t: T): Promise<void> {
  await t.adminDb.update(sessions).set({ mfaAt: new Date(t.clock.now) });
}
