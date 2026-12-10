import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;

describe("the data-processing agreement", () => {
  let t: T;
  let n = 0;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const row = async (id: string) => (await t.adminDb.select().from(workspaces).where(eq(workspaces.id, id)))[0]!;
  const accepted = async (cookie: string) =>
    ((await call("GET", "/api/me", cookie)).json() as { workspaces: Array<{ dpaAccepted: boolean }> }).workspaces[0]!
      .dpaAccepted;

  /** A workspace from before the agreement existed: its owner, and a member who isn't the owner. */
  async function olderWorkspace() {
    const email = `dpa${++n}@example.test`;
    const res = await call("POST", "/api/auth/signup", undefined, { companyName: "Acme", name: "Ana", email, password: PASSWORD, acceptDpa: true });
    const owner = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, owner.userId));
    await t.adminDb.update(workspaces).set({ dpaAcceptedAt: null, dpaVersion: null }).where(eq(workspaces.id, owner.workspaceId));
    const memberEmail = `dpa-member${n}@example.test`;
    expect((await call("POST", "/api/members/invite", owner.cookie, { email: memberEmail })).statusCode).toBe(201);
    const mail = t.mailer.sent.filter((m) => m.to === memberEmail).at(-1)!;
    const joined = await call("POST", "/api/members/accept", undefined, { token: tokenIn(mail.text), name: "Max", password: PASSWORD });
    expect(joined.statusCode).toBe(200);
    return { owner, member: { cookie: cookieOf(joined) } };
  }

  it("an older workspace's owner accepts the agreement", async () => {
    const { owner } = await olderWorkspace();
    expect(await accepted(owner.cookie)).toBe(false);
    t.clock.now += 60_000;
    const res = await call("POST", "/api/workspaces/dpa", owner.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
    expect(await accepted(owner.cookie)).toBe(true);
    const ws = await row(owner.workspaceId);
    expect(ws.dpaAcceptedAt?.getTime()).toBe(t.clock.now);
    expect(ws.dpaVersion).toBe("2026-12-placeholder");
  });

  it("only the owner can accept it", async () => {
    const { owner, member } = await olderWorkspace();
    expect(await accepted(member.cookie)).toBe(false);
    const res = await call("POST", "/api/workspaces/dpa", member.cookie);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Only the owner can do this." });
    expect((await row(owner.workspaceId)).dpaAcceptedAt).toBeNull();
    expect((await call("POST", "/api/workspaces/dpa")).statusCode).toBe(401);
  });
});
