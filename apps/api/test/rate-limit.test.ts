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
