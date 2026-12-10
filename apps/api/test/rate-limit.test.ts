import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.js";

describe("auth rate limit", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp({ authRateLimitPerMin: 2 });
    t.app.get("/api/auth/stub", async () => ({ ok: true }));
  });
  afterAll(() => t.close());

  it("returns 429 on the third request to /api/auth/*", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) {
      codes.push((await t.app.inject({ method: "GET", url: "/api/auth/stub" })).statusCode);
    }
    expect(codes).toEqual([200, 200, 429]);
  });

  it("counts percent-encoded paths against the same limit", async () => {
    // The limit was used up by the first test; the router decodes %61 to "a".
    const res = await t.app.inject({ method: "GET", url: "/api/%61uth/stub" });
    expect(res.statusCode).toBe(429);
  });

  it("does not limit other routes", async () => {
    for (let i = 0; i < 5; i++) {
      const res = await t.app.inject({ method: "GET", url: "/api/health" });
      expect(res.statusCode).toBe(200);
    }
  });
});

describe("invite rate limit", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp({ inviteRateLimitPerHour: 2 });
  });
  afterAll(() => t.close());

  it("limits invitations per signed-in user", async () => {
    const signup = async (email: string) => {
      const res = await t.app.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: { companyName: "Acme", name: "Ana", email, password: "correct horse battery", acceptDpa: true },
      });
      const c = res.cookies.find((x) => x.name === "sc_session")!;
      const mail = t.mailer.sent.filter((m) => m.to === email).at(-1)!;
      const token = new URL(/https?:\/\/\S+/.exec(mail.text)![0]).searchParams.get("token")!;
      await t.app.inject({ method: "POST", url: "/api/auth/verify", payload: { token } });
      return `sc_session=${c.value}`;
    };
    const a = await signup("inv-a@example.com");
    const b = await signup("inv-b@example.com");
    const send = (cookie: string, n: number) =>
      t.app.inject({ method: "POST", url: "/api/members/invite", headers: { cookie }, payload: { email: `x${n}@example.com` } });
    expect([(await send(a, 1)).statusCode, (await send(a, 2)).statusCode]).toEqual([202, 202]);
    expect((await send(a, 3)).statusCode).toBe(429);
    // Another user from the same IP has their own allowance.
    expect((await send(b, 4)).statusCode).toBe(202);
  });
});
