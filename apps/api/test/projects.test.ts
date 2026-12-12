import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projects, users } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const PASSWORD = "correct horse battery";
const NOT_FOUND = { error: "Project not found." };
const example = JSON.parse(
  readFileSync(new URL("../../../packages/engine/test/fixtures/valid/example.json", import.meta.url), "utf8"),
);

describe("projects", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  async function signup(email: string, companyName = "Acme") {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    return { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
  }
  const create = (cookie: string, body: object) => call("POST", "/api/projects", cookie, body);

  it("creates, lists and reads a project", async () => {
    const { cookie } = await signup("p1@example.com");
    const res = await create(cookie, { name: "  Support agent  ", description: " Tier 1 ", welcome: " Hello " });
    expect(res.statusCode).toBe(201);
    const p = res.json();
    expect(p).toMatchObject({ name: "Support agent", description: "Tier 1", welcome: "Hello", status: "draft" });

    const list = (await call("GET", "/api/projects", cookie)).json();
    expect(list).toEqual([
      {
        id: p.id,
        name: "Support agent",
        description: "Tier 1",
        status: "draft",
        statusChangedAt: t.clock.now,
        deletedAt: null,
        candidateCount: 0,
        lastChangeAt: t.clock.now,
        createdAt: t.clock.now,
        assessment: null,
      },
    ]);

    const got = (await call("GET", `/api/projects/${p.id}`, cookie)).json();
    expect(got).toEqual({
      id: p.id,
      name: "Support agent",
      description: "Tier 1",
      welcome: "Hello",
      status: "draft",
      statusChangedAt: t.clock.now,
      suspendedAt: null,
      deletedAt: null,
      createdAt: t.clock.now,
      fileName: null,
      uploadedAt: null,
      uploadedBy: null,
      assessment: null,
      linkDays: 14,
    });
  });

  it("lists newest first", async () => {
    const { cookie } = await signup("p1b@example.com");
    const a = (await create(cookie, { name: "First" })).json();
    t.clock.now += 1000;
    const b = (await create(cookie, { name: "Second" })).json();
    const list = (await call("GET", "/api/projects", cookie)).json();
    expect(list.map((x: { id: string }) => x.id)).toEqual([b.id, a.id]);
  });

  it("validates project fields", async () => {
    const { cookie } = await signup("p2@example.com");
    for (const body of [
      {},
      { name: "" },
      { name: "   " },
      { name: "x".repeat(81) },
      // Control characters would reach email subjects.
      { name: "Role\r\nBcc: someone@example.test" },
      { name: "ok", description: "x".repeat(301) },
      { name: "ok", welcome: "x".repeat(601) },
    ]) {
      expect((await create(cookie, body)).statusCode, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect((await create(cookie, { name: "x".repeat(80), description: "x".repeat(300), welcome: "x".repeat(600) })).statusCode).toBe(201);
  });

  it("edits", async () => {
    const { cookie } = await signup("p3@example.com");
    const p = (await create(cookie, { name: "Old" })).json();
    const res = await call("PATCH", `/api/projects/${p.id}`, cookie, { name: "New" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: p.id, name: "New" });
    const list = (await call("GET", "/api/projects", cookie)).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ name: "New" });
    expect((await call("PATCH", `/api/projects/${p.id}`, cookie, { name: "" })).statusCode).toBe(400);
    expect((await call("PATCH", `/api/projects/${p.id}`, cookie, {})).json()).toMatchObject({ name: "New" });
  });

  it("duplicate copies the details and the file but not the state", async () => {
    const { cookie } = await signup("p4@example.com");
    const p = (await create(cookie, { name: "Original", description: "D", welcome: "W" })).json();
    const uploadedAt = new Date(t.clock.now - 5000);
    const [ana] = await t.adminDb.select({ id: users.id }).from(users).where(eq(users.email, "p4@example.com"));
    await t.adminDb
      .update(projects)
      .set({ assessment: example, fileName: "example.json", uploadedAt, uploadedBy: ana!.id, status: "archived", archived: true })
      .where(eq(projects.id, p.id));
    t.clock.now += 1000;

    const res = await call("POST", `/api/projects/${p.id}/duplicate`, cookie);
    expect(res.statusCode).toBe(201);
    const copy = res.json();
    expect(copy.id).not.toBe(p.id);
    expect(copy).toMatchObject({
      name: "Original (copy)",
      description: "D",
      welcome: "W",
      status: "ready",
      fileName: "example.json",
      uploadedAt: uploadedAt.getTime(),
      uploadedBy: "Ana",
      createdAt: t.clock.now,
    });
    expect(copy.assessment).toEqual(example);

    const orig = (await call("GET", `/api/projects/${p.id}`, cookie)).json();
    expect(orig.status).toBe("archived");
    expect(orig.createdAt).not.toBe(copy.createdAt);
    const [row] = await t.adminDb.select().from(projects).where(eq(projects.id, copy.id));
    expect(row!.assessment).toEqual(example);
  });

  it("duplicate keeps the name within 80 characters", async () => {
    const { cookie } = await signup("p5@example.com");
    const p = (await create(cookie, { name: "n".repeat(80) })).json();
    const copy = (await call("POST", `/api/projects/${p.id}/duplicate`, cookie)).json();
    expect(copy.name).toHaveLength(80);
    expect(copy.name.endsWith(" (copy)")).toBe(true);
  });

  it("duplicate truncates by code point and never leaves a space before the suffix", async () => {
    const { cookie } = await signup("p5b@example.com");
    const dup = async (name: string) => {
      const p = (await create(cookie, { name })).json();
      return (await call("POST", `/api/projects/${p.id}/duplicate`, cookie)).json().name as string;
    };
    // The cut (73 characters kept) lands right after a space.
    expect(await dup("n".repeat(72) + " " + "m".repeat(7))).toBe("n".repeat(72) + " (copy)");
    // An emoji sits at the cut: it is kept whole or dropped whole, never split.
    const kept = await dup("n".repeat(72) + "😀" + "m".repeat(6));
    expect(kept).toBe("n".repeat(72) + "😀 (copy)");
    const dropped = await dup("n".repeat(73) + "😀" + "m".repeat(5));
    expect(dropped).toBe("n".repeat(73) + " (copy)");
  });

  it("link days default to 14, can be set from 1 to 90 and are copied by duplicate", async () => {
    const { cookie } = await signup("p-link@example.com");
    const p = (await create(cookie, { name: "Links" })).json();
    expect(p.linkDays).toBe(14);
    for (const linkDays of [0, 91, 1.5]) {
      expect((await call("PATCH", `/api/projects/${p.id}`, cookie, { linkDays })).statusCode).toBe(400);
    }
    for (const linkDays of [1, 90]) {
      const res = await call("PATCH", `/api/projects/${p.id}`, cookie, { linkDays });
      expect(res.statusCode).toBe(200);
      expect(res.json().linkDays).toBe(linkDays);
    }
    const copy = (await call("POST", `/api/projects/${p.id}/duplicate`, cookie)).json();
    expect(copy.linkDays).toBe(90);
  });

  it("deletes a project", async () => {
    const { cookie } = await signup("p6@example.com");
    const p = (await create(cookie, { name: "Gone" })).json();
    expect((await call("DELETE", `/api/projects/${p.id}`, cookie)).statusCode).toBe(204);
    const res = await call("GET", `/api/projects/${p.id}`, cookie);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(NOT_FOUND);
  });

  it("a malformed id is a 404 too", async () => {
    const { cookie } = await signup("p6b@example.com");
    const res = await call("GET", "/api/projects/not-a-uuid", cookie);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(NOT_FOUND);
    expect((await call("DELETE", "/api/projects/not-a-uuid", cookie)).statusCode).toBe(404);
  });

  it("another workspace's project is invisible and untouchable", async () => {
    const a = await signup("p7a@example.com", "Alpha");
    const b = await signup("p7b@example.com", "Bravo");
    const p = (await create(a.cookie, { name: "Secret" })).json();
    const url = `/api/projects/${p.id}`;
    for (const res of [
      await call("GET", url, b.cookie),
      await call("PATCH", url, b.cookie, { name: "Hacked" }),
      await call("POST", `${url}/status`, b.cookie, { action: "delete" }),
      await call("POST", `${url}/duplicate`, b.cookie),
      await call("DELETE", url, b.cookie),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
    expect((await call("GET", "/api/projects", b.cookie)).json()).toEqual([]);
    const after = (await call("GET", url, a.cookie)).json();
    expect(after).toMatchObject({ name: "Secret", status: "draft" });
    expect((await call("GET", "/api/projects", a.cookie)).json()).toHaveLength(1);
  });

  it("signed-out requests get 401", async () => {
    const id = "00000000-0000-4000-8000-000000000000";
    expect((await call("GET", "/api/projects")).statusCode).toBe(401);
    expect((await call("POST", "/api/projects", undefined, { name: "x" })).statusCode).toBe(401);
    expect((await call("GET", `/api/projects/${id}`)).statusCode).toBe(401);
    expect((await call("PATCH", `/api/projects/${id}`, undefined, { name: "x" })).statusCode).toBe(401);
    expect((await call("POST", `/api/projects/${id}/duplicate`)).statusCode).toBe(401);
    expect((await call("DELETE", `/api/projects/${id}`)).statusCode).toBe(401);
  });
});
