import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.js";

const MARKER = "skillcheck-web-marker";

describe("web app serving", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  let webDist: string;
  beforeAll(async () => {
    webDist = mkdtempSync(join(tmpdir(), "skillcheck-web-"));
    mkdirSync(join(webDist, "assets"));
    writeFileSync(join(webDist, "index.html"), `<!doctype html><html><body>${MARKER}</body></html>`);
    writeFileSync(join(webDist, "assets", "app-abc123.js"), "console.log(1);");
    t = await testApp({ webDist });
  });
  afterAll(async () => {
    await t.close();
    rmSync(webDist, { recursive: true, force: true });
  });

  it("serves index.html for deep links like /app/members and /join?token=x", async () => {
    for (const url of ["/", "/app/members", "/join?token=x"]) {
      const res = await t.app.inject({ method: "GET", url });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain(MARKER);
    }
  });

  it("keeps JSON 404 for unknown /api paths", async () => {
    const res = await t.app.inject({ method: "GET", url: "/api/nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Not found" });
  });

  it("caches hashed assets for a year and index.html never", async () => {
    const asset = await t.app.inject({ method: "GET", url: "/assets/app-abc123.js" });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    const page = await t.app.inject({ method: "GET", url: "/app/members" });
    expect(page.headers["cache-control"]).toBe("no-cache");
    const index = await t.app.inject({ method: "GET", url: "/index.html" });
    expect(index.headers["cache-control"]).toBe("no-cache");
  });

  it("sends the CSP and other security headers on pages and API responses", async () => {
    for (const url of ["/app/members", "/api/health"]) {
      const res = await t.app.inject({ method: "GET", url });
      const csp = String(res.headers["content-security-policy"]);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("https://fonts.gstatic.com");
      expect(csp).toContain("https://fonts.googleapis.com");
      expect(res.headers["strict-transport-security"]).toContain("max-age=31536000");
      expect(res.headers["referrer-policy"]).toBe("no-referrer");
    }
  });
});

describe("without WEB_DIST", () => {
  it("nothing is served at /", async () => {
    const t = await testApp();
    try {
      const res = await t.app.inject({ method: "GET", url: "/" });
      expect(res.statusCode).toBe(404);
    } finally {
      await t.close();
    }
  });
});
