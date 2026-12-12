import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";
import { emailTokens, memberships, sessions, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;

describe("auth", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp({}, {}, { autoConfirm: false });
  });
  afterAll(() => t.close());

  const post = (url: string, payload: unknown, cookie?: string) =>
    t.app.inject({ method: "POST", url, payload: payload as object, headers: cookie ? { cookie } : {} });
  const get = (url: string, cookie: string) => t.app.inject({ method: "GET", url, headers: { cookie } });
  const signup = (email: string, over: Record<string, unknown> = {}) =>
    post("/api/auth/signup", {
      companyName: "Acme",
      name: "Ana",
      email,
      password: "correct horse battery",
      acceptDpa: true,
      ...over,
    });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;

  it("signs up, creates workspace with owner, sends a verification link", async () => {
    const res = await signup("ana@example.com");
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const me = await get("/api/me", cookieOf(res));
    expect(me.statusCode).toBe(200);
    expect(me.json()).toEqual({
      user: { id: body.userId, name: "Ana", email: "ana@example.com", emailVerified: false },
      workspaces: [
        {
          id: body.workspaceId,
          name: "Acme",
          isOwner: true,
          role: "owner",
          privacyNotice: DEFAULT_PRIVACY_NOTICE,
          brandColor: "#4430f4",
          logoUrl: null,
          dpaAccepted: true,
        },
      ],
      currentWorkspaceId: body.workspaceId,
      platformAdmin: false,
      platformMfa: null,
      blockedOwned: [],
      twoFactor: { state: "ok", on: false, since: null, backupCodesLeft: 0, requiredBy: [] },
    });
    expect(lastMailTo("ana@example.com").text).toContain("http://localhost:5173/verify?token=");
  });

  it("signup creates exactly one user, workspace and membership, and leaves no orphans on 409", async () => {
    const count = async () => ({
      users: (await t.adminDb.select().from(users)).length,
      workspaces: (await t.adminDb.select().from(workspaces)).length,
      memberships: (await t.adminDb.select().from(memberships)).length,
    });
    const before = await count();
    expect((await signup("atomic@example.com")).statusCode).toBe(201);
    const after = await count();
    expect(after).toEqual({
      users: before.users + 1,
      workspaces: before.workspaces + 1,
      memberships: before.memberships + 1,
    });
    expect((await signup("ATOMIC@example.com")).statusCode).toBe(409);
    expect(await count()).toEqual(after);
  });

  it("signup stays 201 with a session when the verification mail fails", async () => {
    const original = t.mailer.send;
    t.mailer.send = async () => {
      throw new Error("smtp down");
    };
    try {
      const res = await signup("nomail@example.com");
      expect(res.statusCode).toBe(201);
      expect((await get("/api/me", cookieOf(res))).statusCode).toBe(200);
      const rows = await t.adminDb.select().from(users).where(eq(users.email, "nomail@example.com"));
      expect(rows).toHaveLength(1);
    } finally {
      t.mailer.send = original;
    }
  });

  it("signup rejects an existing email in any case", async () => {
    await signup("dup@example.com");
    const res = await signup("  DUP@Example.com ");
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("An account with this email already exists. Sign in instead.");
  });

  it("sign-up needs the agreement and stores when it was accepted", async () => {
    for (const acceptDpa of [undefined, false]) {
      const res = await signup("nodpa@example.com", { acceptDpa });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe("acceptDpa: Accept the data-processing agreement to sign up.");
    }
    expect(await t.adminDb.select().from(users).where(eq(users.email, "nodpa@example.com"))).toEqual([]);

    const res = await signup("dpa@example.com");
    expect(res.statusCode).toBe(201);
    const [ws] = await t.adminDb.select().from(workspaces).where(eq(workspaces.id, res.json().workspaceId));
    expect(ws!.dpaAcceptedAt?.getTime()).toBe(t.clock.now);
    expect(ws!.dpaVersion).toBe("2026-12-placeholder");
  });

  it("rejects passwords shorter than 10 characters", async () => {
    const res = await signup("short@example.com", { password: "123456789" });
    expect(res.statusCode).toBe(400);
  });

  it("verifies email once", async () => {
    const su = await signup("ver@example.com");
    const token = tokenIn(lastMailTo("ver@example.com").text);
    const ok = await post("/api/auth/verify", { token }, cookieOf(su));
    expect(ok.statusCode).toBe(200);
    const [u] = await t.db.select().from(users).where(eq(users.email, "ver@example.com"));
    expect(u!.emailVerifiedAt).not.toBeNull();
    const again = await post("/api/auth/verify", { token }, cookieOf(su));
    expect(again.statusCode).toBe(400);
    expect(again.json().error).toBe("This link has expired or was already used.");
  });

  it("confirming an address needs the account's own session: a stranger's click proves nothing", async () => {
    // Someone signs up with another person's address and their own password.
    const squatter = await signup("victim@example.com");
    const token = tokenIn(lastMailTo("victim@example.com").text);
    // The real owner of the mailbox clicks the unexpected link, signed out or signed in as someone else.
    const signedOut = await post("/api/auth/verify", { token });
    expect(signedOut.statusCode).toBe(401);
    expect(signedOut.json()).toEqual({ error: "Sign in to confirm your email address." });
    const other = await signup("someone-else@example.com");
    const wrong = await post("/api/auth/verify", { token }, cookieOf(other));
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json()).toEqual({ error: "This link is for another account. Sign out, then sign in with the account it was sent to." });
    const [u] = await t.db.select().from(users).where(eq(users.email, "victim@example.com"));
    expect(u!.emailVerifiedAt).toBeNull();
    // The link was not used up by those refusals: the account itself can still confirm.
    expect((await post("/api/auth/verify", { token }, cookieOf(squatter))).statusCode).toBe(200);
  });

  it("the verification email tells a stranger not to click", async () => {
    await signup("warned@example.com");
    expect(lastMailTo("warned@example.com").text).toContain("If you didn't create a Vettora account, ignore this email");
  });

  it("a company or person name with a web address is refused (names appear in emails to others)", async () => {
    for (const bad of [{ companyName: "Prize at www.claim.example" }, { name: "See https://claim.example" }]) {
      expect((await signup("url-name@example.test", bad)).statusCode).toBe(400);
    }
    // A dot alone is fine (Acme.io, J. Smith).
    expect((await signup("url-name-ok@example.test", { companyName: "Acme.io", name: "J. Smith" })).statusCode).toBe(201);
  });

  it("resend sends a fresh verification link that works; requires sign-in; no-op once verified", async () => {
    expect((await post("/api/auth/verify/resend", {})).statusCode).toBe(401);
    const su = await signup("resend@example.com");
    const first = tokenIn(lastMailTo("resend@example.com").text);
    const sent = t.mailer.sent.length;
    // One link a minute per account.
    t.clock.now += 60_000;
    const res = await post("/api/auth/verify/resend", {}, cookieOf(su));
    expect(res.statusCode).toBe(202);
    expect(t.mailer.sent.length).toBe(sent + 1);
    const second = tokenIn(lastMailTo("resend@example.com").text);
    expect(second).not.toBe(first);
    expect((await post("/api/auth/verify", { token: second }, cookieOf(su))).statusCode).toBe(200);
    const again = await post("/api/auth/verify/resend", {}, cookieOf(su));
    expect(again.statusCode).toBe(200);
    expect(t.mailer.sent.length).toBe(sent + 1);
  });

  it("a completed password reset marks the email as verified", async () => {
    const su = await signup("resetver@example.com");
    expect((await get("/api/me", cookieOf(su))).json().user.emailVerified).toBe(false);
    await post("/api/auth/password-reset/request", { email: "resetver@example.com" });
    const token = tokenIn(lastMailTo("resetver@example.com").text);
    const ok = await post("/api/auth/password-reset/confirm", { token, password: "a brand new password" });
    expect(ok.statusCode).toBe(200);
    expect((await get("/api/me", cookieOf(ok))).json().user.emailVerified).toBe(true);
  });

  it("signin wrong password gives the same message as unknown email", async () => {
    await signup("sign@example.com");
    const wrong = await post("/api/auth/signin", { email: "sign@example.com", password: "nope nope nope" });
    const unknown = await post("/api/auth/signin", { email: "ghost@example.com", password: "nope nope nope" });
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json()).toEqual({ error: "Wrong email or password." });
    expect(unknown.json()).toEqual(wrong.json());
    const ok = await post("/api/auth/signin", { email: "SIGN@example.com", password: "correct horse battery" });
    expect(ok.statusCode).toBe(200);
    const me = await get("/api/me", cookieOf(ok));
    expect(me.json().user.email).toBe("sign@example.com");
    expect(me.json().currentWorkspaceId).toBe(me.json().workspaces[0].id);
  });

  it("signout clears the session, also when signed out", async () => {
    const res = await signup("out@example.com");
    const out = await post("/api/auth/signout", {}, cookieOf(res));
    expect(out.statusCode).toBe(204);
    expect((await get("/api/me", cookieOf(res))).statusCode).toBe(401);
    expect((await post("/api/auth/signout", {})).statusCode).toBe(204);
  });

  it("reset token works once and expires after 1 hour", async () => {
    const su = await signup("reset@example.com");
    const other = await post("/api/auth/signin", { email: "reset@example.com", password: "correct horse battery" });
    await post("/api/auth/password-reset/request", { email: "reset@example.com" });
    const mail = lastMailTo("reset@example.com");
    expect(mail.text).toContain("/reset/confirm?token=");
    const token = tokenIn(mail.text);
    const ok = await post("/api/auth/password-reset/confirm", { token, password: "a brand new password" });
    expect(ok.statusCode).toBe(200);
    // every earlier session ended; the new one works
    for (const old of [su, other]) {
      expect((await get("/api/me", cookieOf(old))).statusCode).toBe(401);
    }
    const me = await get("/api/me", cookieOf(ok));
    expect(me.statusCode).toBe(200);
    expect(me.json().currentWorkspaceId).toBe(su.json().workspaceId);
    expect(
      (await post("/api/auth/signin", { email: "reset@example.com", password: "a brand new password" })).statusCode,
    ).toBe(200);
    expect(
      (await post("/api/auth/signin", { email: "reset@example.com", password: "correct horse battery" })).statusCode,
    ).toBe(401);
    // single use
    const again = await post("/api/auth/password-reset/confirm", { token, password: "another password 1" });
    expect(again.statusCode).toBe(400);
    // expiry
    await post("/api/auth/password-reset/request", { email: "reset@example.com" });
    const token2 = tokenIn(lastMailTo("reset@example.com").text);
    t.clock.now += 3_600_001;
    const late = await post("/api/auth/password-reset/confirm", { token: token2, password: "another password 1" });
    expect(late.statusCode).toBe(400);
  });

  it("password reset request does not reveal whether the account exists", async () => {
    await signup("exists@example.com");
    const before = t.mailer.sent.length;
    const a = await post("/api/auth/password-reset/request", { email: "exists@example.com" });
    expect(t.mailer.sent.length).toBe(before + 1);
    const b = await post("/api/auth/password-reset/request", { email: "nobody@example.com" });
    expect(t.mailer.sent.length).toBe(before + 1);
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(202);
    expect(b.json()).toEqual(a.json());
  });

  it("password reset request answers before the mail is sent, so a slow or failing send reveals nothing", async () => {
    await signup("slowmail@example.com");
    const send = t.mailer.send;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    t.mailer.send = async () => {
      await held;
      throw new Error("smtp down");
    };
    try {
      const res = await post("/api/auth/password-reset/request", { email: "slowmail@example.com" });
      expect(res.statusCode).toBe(202);
    } finally {
      release();
      t.mailer.send = send;
    }
  });

  it("stores only hashes of tokens", async () => {
    await signup("raw@example.com");
    const token = tokenIn(lastMailTo("raw@example.com").text);
    const rows = await t.adminDb.select().from(emailTokens);
    expect(rows.some((r) => r.id === token)).toBe(false);
    expect((await t.adminDb.select().from(sessions)).some((s) => s.id === token)).toBe(false);
  });
});
