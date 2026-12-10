import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { candidates, invitations, projects } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

describe("delete everything about an email address", () => {
  let t: T;
  let n = 0;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const erase = (cookie: string | undefined, email: string) => call("POST", "/api/candidates/erase", cookie, { email });

  async function signup() {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Acme",
      name: "Ana",
      email: `erase${++n}@example.test`,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === "sc_session")!;
    return { cookie: `sc_session=${c.value}`, ...(res.json() as { workspaceId: string }) };
  }
  /** A candidate with one invitation. */
  async function candidate(ws: { cookie: string; workspaceId: string }, email: string) {
    const res = await call("POST", "/api/candidates", ws.cookie, { name: "Bea Lane", email });
    expect(res.statusCode).toBe(201);
    const id = res.json().id as string;
    const [p] = await t.adminDb.insert(projects).values({ workspaceId: ws.workspaceId, name: "Support" }).returning();
    await t.adminDb
      .insert(invitations)
      .values({ workspaceId: ws.workspaceId, projectId: p!.id, candidateId: id, expiresAt: new Date(t.clock.now + 86400000) });
    return id;
  }
  const exists = async (id: string) => (await t.adminDb.select().from(candidates).where(eq(candidates.id, id))).length === 1;

  it("erase by email ignores case", async () => {
    const ws = await signup();
    const bea = await candidate(ws, "Bea.Lane@Example.test");
    const other = await candidate(ws, "cid@example.test");
    const res = await erase(ws.cookie, " BEA.LANE@example.TEST ");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(await exists(bea)).toBe(false);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.candidateId, bea))).toEqual([]);
    expect(await exists(other)).toBe(true);
  });

  it("erasing an unknown email answers the same", async () => {
    const ws = await signup();
    const bea = await candidate(ws, "bea@example.test");
    const res = await erase(ws.cookie, "nobody@example.test");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(await exists(bea)).toBe(true);
    expect((await erase(ws.cookie, "not an email")).statusCode).toBe(400);
    expect((await erase(undefined, "bea@example.test")).statusCode).toBe(401);
  });

  it("erase doesn't reach another workspace", async () => {
    const a = await signup();
    const b = await signup();
    const inA = await candidate(a, "same@example.test");
    const inB = await candidate(b, "same@example.test");
    expect((await erase(a.cookie, "same@example.test")).statusCode).toBe(200);
    expect(await exists(inA)).toBe(false);
    expect(await exists(inB)).toBe(true);
  });
});
