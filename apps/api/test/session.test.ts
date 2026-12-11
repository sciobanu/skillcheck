import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpError } from "../src/http/errors.js";
import { clearSession, issueSession, requireMember, requireUser } from "../src/http/session.js";
import { memberships, sessions, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

const SESSION_MS = 30 * 24 * 3600 * 1000;

describe("sessions and guards", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  const wsA = randomUUID();
  const wsB = randomUUID();
  const userId = randomUUID();

  beforeAll(async () => {
    t = await testApp({}, {}, { autoConfirm: false });
    await t.adminDb.insert(workspaces).values([
      { id: wsA, name: "A" },
      { id: wsB, name: "B" },
    ]);
    await t.adminDb
      .insert(users)
      .values({ id: userId, name: "Ann", email: "ann@example.com", passwordHash: "x", emailVerifiedAt: new Date() });
    await t.adminDb.insert(memberships).values({ workspaceId: wsA, userId });

    t.app.post<{ Querystring: { ws?: string } }>("/api/test/login", async (req, reply) => {
      await issueSession(reply, userId, req.query.ws ?? null);
      return { ok: true };
    });
    t.app.post("/api/test/logout", async (_req, reply) => {
      await clearSession(reply);
      return { ok: true };
    });
    t.app.get("/api/test/me", { preHandler: requireUser }, async (req) => ({
      id: req.user!.id,
      workspaceId: req.workspaceId,
    }));
    t.app.get("/api/test/ws", { preHandler: [requireUser, requireMember] }, async () => ({ ok: true }));
    t.app.get("/api/test/boom", async () => {
      throw new Error("secret detail");
    });
    t.app.get("/api/test/teapot", async () => {
      throw new HttpError(418, "Short and stout");
    });
  });
  afterAll(() => t.close());

  function cookieOf(res: { cookies: Array<{ name: string; value: string }> }) {
    const c = res.cookies.find((x) => x.name === "sc_session");
    return c ? `sc_session=${c.value}` : "";
  }

  async function login(ws?: string) {
    const res = await t.app.inject({ method: "POST", url: `/api/test/login${ws ? `?ws=${ws}` : ""}` });
    expect(res.statusCode).toBe(200);
    return res;
  }

  it("an account whose email isn't confirmed reaches only its own details and the sign-in routes", async () => {
    const id = randomUUID();
    await t.adminDb.insert(users).values({ id, name: "Una", email: "una@example.com", passwordHash: "x" });
    await t.adminDb.insert(memberships).values({ workspaceId: wsA, userId: id });
    t.app.post("/api/test/login-una", async (_req, reply) => {
      await issueSession(reply, id, wsA);
      return { ok: true };
    });
    const cookie = cookieOf(await t.app.inject({ method: "POST", url: "/api/test/login-una" }));
    for (const url of ["/api/test/me", "/api/test/ws", "/api/projects", "/api/candidates", "/api/members"]) {
      const res = await t.app.inject({ method: "GET", url, headers: { cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toEqual({ error: "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one." });
    }
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: "POST", url: "/api/auth/signout", headers: { cookie } })).statusCode).toBe(204);
  });

  it("requireUser answers 401 without a cookie", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/test/me" });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: "Sign in required" });
  });

  it("issues an httpOnly lax cookie and loads user and workspace", async () => {
    const res = await login(wsA);
    const cookie = res.cookies.find((x) => x.name === "sc_session")!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe("Lax");
    expect(cookie.path).toBe("/");
    expect(cookie.secure).toBeFalsy();
    const me = await t.app.inject({ method: "GET", url: "/api/test/me", headers: { cookie: cookieOf(res) } });
    expect(me.json()).toEqual({ id: userId, workspaceId: wsA });
  });

  it("stores the SHA-256 of the token, not the token, with a 30 day expiry", async () => {
    const res = await login();
    const rows = await t.adminDb.select().from(sessions).where(eq(sessions.userId, userId));
    const row = rows[rows.length - 1]!;
    expect(row.id).toMatch(/^[0-9a-f]{64}$/);
    expect(cookieOf(res)).not.toContain(row.id);
    expect(row.expiresAt.getTime()).toBe(t.clock.now + SESSION_MS);
  });

  it("treats a tampered cookie as signed out", async () => {
    const res = await login();
    const me = await t.app.inject({
      method: "GET",
      url: "/api/test/me",
      headers: { cookie: cookieOf(res) + "x" },
    });
    expect(me.statusCode).toBe(401);
  });

  it("treats an expired session as signed out", async () => {
    const res = await login();
    const real = t.clock.now;
    t.clock.now = real + SESSION_MS + 1;
    const me = await t.app.inject({ method: "GET", url: "/api/test/me", headers: { cookie: cookieOf(res) } });
    t.clock.now = real;
    expect(me.statusCode).toBe(401);
  });

  it("requireMember allows members and rejects others", async () => {
    const ok = await login(wsA);
    const yes = await t.app.inject({ method: "GET", url: "/api/test/ws", headers: { cookie: cookieOf(ok) } });
    expect(yes.statusCode).toBe(200);

    const other = await login(wsB);
    const no = await t.app.inject({ method: "GET", url: "/api/test/ws", headers: { cookie: cookieOf(other) } });
    expect(no.statusCode).toBe(403);
    expect(no.json()).toEqual({ error: "Not a member of this organization" });

    const none = await login();
    const noWs = await t.app.inject({ method: "GET", url: "/api/test/ws", headers: { cookie: cookieOf(none) } });
    expect(noWs.statusCode).toBe(403);
  });

  it("clearSession deletes the row and clears the cookie", async () => {
    const res = await login(wsA);
    const out = await t.app.inject({ method: "POST", url: "/api/test/logout", headers: { cookie: cookieOf(res) } });
    expect(out.cookies.find((x) => x.name === "sc_session")?.value).toBe("");
    const me = await t.app.inject({ method: "GET", url: "/api/test/me", headers: { cookie: cookieOf(res) } });
    expect(me.statusCode).toBe(401);
  });

  it("maps HttpError and hides internal errors", async () => {
    const teapot = await t.app.inject({ method: "GET", url: "/api/test/teapot" });
    expect(teapot.statusCode).toBe(418);
    expect(teapot.json()).toEqual({ error: "Short and stout" });
    const boom = await t.app.inject({ method: "GET", url: "/api/test/boom" });
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toEqual({ error: "Internal error" });
  });
});
