import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";
import { workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;
const PASSWORD = "correct horse battery";
const NOT_ADMIN = { error: "Only admins can do this." };
const NOT_AN_IMAGE = { error: "This file isn't a PNG, JPEG or WebP image." };

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("rest of a png")]);
const dataUrl = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString("base64")}`;
const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

describe("workspace settings", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;

  let n = 0;
  async function owner() {
    const email = `set${++n}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, { companyName: "Acme", name: "Ana", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const v = await call("POST", "/api/auth/verify", cookieOf(res), { token: tokenIn(lastMailTo(email).text) });
    expect(v.statusCode).toBe(200);
    return { cookie: cookieOf(res), ...(res.json() as { workspaceId: string }) };
  }
  /** A second person who joins the owner's workspace as a plain member. */
  async function memberOf(ownerCookie: string) {
    const email = `mem${++n}@example.com`;
    expect((await call("POST", "/api/members/invite", ownerCookie, { email })).statusCode).toBe(201);
    const acc = await call("POST", "/api/members/accept", undefined, {
      token: tokenIn(lastMailTo(email).text),
      name: "Mo",
      password: PASSWORD,
    });
    expect(acc.statusCode).toBe(200);
    return cookieOf(acc);
  }
  const uploadLogo = (cookie: string, url: string, width = 120, height = 40) =>
    call("PUT", "/api/settings/logo", cookie, { dataUrl: url, width, height });

  it("a member reads the settings", async () => {
    const o = await owner();
    const expected = {
      name: "Acme",
      brandColor: "#0b57d0",
      logoUrl: null,
      privacyNotice: "",
      defaultPrivacyNotice: DEFAULT_PRIVACY_NOTICE,
      retentionMonths: 6,
      notifySubmissions: true,
    };
    const res = await call("GET", "/api/settings", o.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ...expected, isOwner: true, role: "owner" });
    const m = await memberOf(o.cookie);
    expect((await call("GET", "/api/settings", m)).json()).toEqual({ ...expected, isOwner: false, role: "member" });
    expect((await call("GET", "/api/settings")).statusCode).toBe(401);
  });

  it("the owner changes name, colour, notice and retention", async () => {
    const o = await owner();
    const res = await call("PATCH", "/api/settings", o.cookie, {
      name: " Acme Labs ",
      brandColor: "#AA3300",
      privacyNotice: "  Our own notice.  ",
      retentionMonths: 12,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      name: "Acme Labs",
      brandColor: "#AA3300",
      privacyNotice: "Our own notice.",
      retentionMonths: 12,
      isOwner: true,
    });
    // A partial change leaves the rest alone; an empty notice goes back to the default.
    const again = await call("PATCH", "/api/settings", o.cookie, { privacyNotice: "" });
    expect(again.json()).toMatchObject({ name: "Acme Labs", privacyNotice: "", retentionMonths: 12 });
    const me = (await call("GET", "/api/me", o.cookie)).json();
    expect(me.workspaces[0]).toMatchObject({ name: "Acme Labs", brandColor: "#AA3300", logoUrl: null });
  });

  it("a member switches their own submission emails", async () => {
    const o = await owner();
    const m = await memberOf(o.cookie);
    const off = await call("PUT", "/api/settings/notifications", m, { submissions: false });
    expect(off.statusCode).toBe(200);
    expect(off.json()).toEqual({ submissions: false });
    expect((await call("GET", "/api/settings", m)).json().notifySubmissions).toBe(false);
    // The owner's own switch is untouched.
    expect((await call("GET", "/api/settings", o.cookie)).json().notifySubmissions).toBe(true);
    const on = await call("PUT", "/api/settings/notifications", m, { submissions: true });
    expect(on.json()).toEqual({ submissions: true });
    expect((await call("GET", "/api/settings", m)).json().notifySubmissions).toBe(true);
    expect((await call("PUT", "/api/settings/notifications", m, { submissions: "no" })).statusCode).toBe(400);
    expect((await call("PUT", "/api/settings/notifications", undefined, { submissions: false })).statusCode).toBe(401);
  });

  it("a member who isn't an admin can't change settings", async () => {
    const o = await owner();
    const m = await memberOf(o.cookie);
    const res = await call("PATCH", "/api/settings", m, { name: "Hijacked" });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual(NOT_ADMIN);
    expect((await uploadLogo(m, dataUrl("image/png", PNG))).json()).toEqual(NOT_ADMIN);
    expect((await call("DELETE", "/api/settings/logo", m)).statusCode).toBe(403);
    expect((await call("GET", "/api/settings", o.cookie)).json().name).toBe("Acme");
  });

  it("out-of-range retention and a malformed colour are refused", async () => {
    const o = await owner();
    for (const body of [
      { retentionMonths: 0 },
      { retentionMonths: 25 },
      { retentionMonths: 1.5 },
      { brandColor: "red" },
      { brandColor: "#12345" },
      { brandColor: "#12345g" },
      { privacyNotice: "x".repeat(3001) },
      { name: "" },
    ]) {
      expect((await call("PATCH", "/api/settings", o.cookie, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect((await call("GET", "/api/settings", o.cookie)).json()).toMatchObject({ brandColor: "#0b57d0", retentionMonths: 6 });
  });

  it("the owner uploads a logo and it is served with a long cache", async () => {
    const o = await owner();
    const res = await uploadLogo(o.cookie, dataUrl("image/png", PNG));
    expect(res.statusCode).toBe(200);
    const url = `/api/logos/${o.workspaceId}/${hashOf(PNG)}`;
    expect(res.json().logoUrl).toBe(url);
    const me = (await call("GET", "/api/me", o.cookie)).json();
    expect(me.workspaces[0].logoUrl).toBe(url);

    const img = await call("GET", url);
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(img.headers["x-content-type-options"]).toBe("nosniff");
    expect(img.rawPayload.equals(PNG)).toBe(true);

    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
    for (const [type, bytes] of [["image/jpeg", jpeg], ["image/webp", webp]] as const) {
      const r = await uploadLogo(o.cookie, dataUrl(type, bytes));
      expect(r.statusCode, type).toBe(200);
      const served = await call("GET", r.json().logoUrl);
      expect(served.headers["content-type"]).toBe(type);
    }
  });

  it("a logo whose bytes aren't PNG, JPEG or WebP is refused", async () => {
    const o = await owner();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const html = Buffer.from("<!DOCTYPE html><html><body>hi</body></html>");
    for (const url of [
      dataUrl("image/svg+xml", svg),
      dataUrl("image/png", svg),
      dataUrl("image/png", html),
      dataUrl("image/jpeg", PNG),
      "not a data url",
    ]) {
      const res = await uploadLogo(o.cookie, url);
      expect(res.statusCode, url.slice(0, 30)).toBe(400);
      expect(res.json()).toEqual(NOT_AN_IMAGE);
    }
    expect((await uploadLogo(o.cookie, dataUrl("image/png", PNG), 0, 40)).statusCode).toBe(400);
    expect((await uploadLogo(o.cookie, dataUrl("image/png", PNG), 120, 4097)).statusCode).toBe(400);
    expect((await call("GET", "/api/settings", o.cookie)).json().logoUrl).toBeNull();
  });

  it("a logo over 200 KB is refused", async () => {
    const o = await owner();
    const exact = Buffer.concat([PNG, Buffer.alloc(200 * 1024 - PNG.length)]);
    expect((await uploadLogo(o.cookie, dataUrl("image/png", exact))).statusCode).toBe(200);
    const res = await uploadLogo(o.cookie, dataUrl("image/png", Buffer.concat([exact, Buffer.from([0])])));
    expect(res.statusCode).toBe(413);
    expect(res.json()).toEqual({ error: "The logo can be at most 200 KB." });
  });

  it("a logo url with a wrong hash is not found", async () => {
    const o = await owner();
    const other = await owner();
    await uploadLogo(o.cookie, dataUrl("image/png", PNG));
    const hash = hashOf(PNG);
    expect((await call("GET", `/api/logos/${o.workspaceId}/0123456789abcdef`)).statusCode).toBe(404);
    expect((await call("GET", `/api/logos/${other.workspaceId}/${hash}`)).statusCode).toBe(404);
    expect((await call("GET", `/api/logos/00000000-0000-4000-8000-000000000000/${hash}`)).statusCode).toBe(404);
    expect((await call("GET", `/api/logos/not-a-uuid/${hash}`)).statusCode).toBe(404);
    // A blocked company's logo is not served either.
    expect((await call("GET", `/api/logos/${o.workspaceId}/${hash}`)).statusCode).toBe(200);
    await t.adminDb.update(workspaces).set({ status: "blocked" }).where(eq(workspaces.id, o.workspaceId));
    expect((await call("GET", `/api/logos/${o.workspaceId}/${hash}`)).statusCode).toBe(404);
  });

  it("removing the logo stops serving it", async () => {
    const o = await owner();
    const url = (await uploadLogo(o.cookie, dataUrl("image/png", PNG))).json().logoUrl;
    const res = await call("DELETE", "/api/settings/logo", o.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().logoUrl).toBeNull();
    expect((await call("GET", url)).statusCode).toBe(404);
  });

  it("another workspace's settings are unaffected", async () => {
    const a = await owner();
    const b = await owner();
    await call("PATCH", "/api/settings", a.cookie, { name: "Alpha", brandColor: "#112233", retentionMonths: 3 });
    await uploadLogo(a.cookie, dataUrl("image/png", PNG));
    expect((await call("GET", "/api/settings", b.cookie)).json()).toMatchObject({
      name: "Acme",
      brandColor: "#0b57d0",
      logoUrl: null,
      retentionMonths: 6,
    });
  });
});
