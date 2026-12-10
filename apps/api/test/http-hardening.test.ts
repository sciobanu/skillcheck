import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.js";

describe("cross-site requests and caching", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const signout = (origin?: string) =>
    t.app.inject({ method: "POST", url: "/api/auth/signout", headers: origin ? { origin } : {} });

  it("refuses a change sent from another site", async () => {
    const res = await signout("https://evil.example");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "This request came from another site and was refused." });
    expect((await signout("null")).statusCode).toBe(403);
  });

  it("allows changes from the app and from clients that send no Origin", async () => {
    expect((await signout("http://localhost:5173")).statusCode).toBe(204);
    expect((await signout()).statusCode).toBe(204);
  });

  it("allows reads from anywhere", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/health", headers: { origin: "https://evil.example" } });
    expect(res.statusCode).toBe(200);
  });

  it("API answers are never stored by the browser", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/health" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });
});
