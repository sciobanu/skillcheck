import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withWorkspace } from "../src/db/client.js";
import { memberships, users, workspaces } from "../src/db/schema.js";
import { countInviteEmail, countStart, getUsage, notifyCapReached } from "../src/usage/service.js";
import { rejectionText } from "./helpers/db.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const PASSWORD = "correct horse battery";

describe("usage", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  async function signup(email: string, companyName = "Acme") {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName, name: "Ana", email, password: PASSWORD, acceptDpa: true },
    });
    expect(res.statusCode).toBe(201);
    return { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
  }
  const setCap = (workspaceId: string, cap: number) =>
    t.adminDb.update(workspaces).set({ monthlyCap: cap }).where(eq(workspaces.id, workspaceId));
  const start = (workspaceId: string, now = t.clock.now) =>
    withWorkspace(t.db, workspaceId, (tx) => countStart(tx, workspaceId, now));
  const usageOf = (workspaceId: string, now = t.clock.now) =>
    withWorkspace(t.db, workspaceId, (tx) => getUsage(tx, workspaceId, now));
  const DEC = Date.UTC(2026, 11, 9);

  it("counts starts until the cap, then refuses", async () => {
    const { workspaceId } = await signup("u1@example.test");
    await setCap(workspaceId, 2);
    expect(await start(workspaceId, DEC)).toEqual({ counted: true, justReached: false });
    expect(await start(workspaceId, DEC)).toEqual({ counted: true, justReached: true });
    expect(await start(workspaceId, DEC)).toEqual({ counted: false, justReached: false });
    expect(await usageOf(workspaceId, DEC)).toMatchObject({ month: "2026-12", started: 2, cap: 2, reached: true });
  });

  it("the count starts again in the next month", async () => {
    const { workspaceId } = await signup("u2@example.test");
    await setCap(workspaceId, 1);
    await start(workspaceId, DEC);
    expect(await start(workspaceId, DEC)).toMatchObject({ counted: false });
    const jan = Date.UTC(2027, 0, 1);
    expect(await start(workspaceId, jan)).toEqual({ counted: true, justReached: true });
    expect(await usageOf(workspaceId, jan)).toMatchObject({ month: "2027-01", started: 1 });
  });

  it("parallel starts at the cap count once", async () => {
    const { workspaceId } = await signup("u3@example.test");
    await setCap(workspaceId, 3);
    await start(workspaceId, DEC);
    await start(workspaceId, DEC);
    const results = await Promise.all(Array.from({ length: 5 }, () => start(workspaceId, DEC)));
    expect(results.filter((r) => r.counted)).toHaveLength(1);
    expect(results.filter((r) => r.justReached)).toHaveLength(1);
    expect((await usageOf(workspaceId, DEC)).started).toBe(3);
  });

  it("each workspace has its own count", async () => {
    const a = await signup("u4a@example.test", "A Co");
    const b = await signup("u4b@example.test", "B Co");
    await setCap(a.workspaceId, 1);
    await start(a.workspaceId, DEC);
    expect(await start(a.workspaceId, DEC)).toMatchObject({ counted: false });
    expect(await start(b.workspaceId, DEC)).toMatchObject({ counted: true });
    expect((await usageOf(b.workspaceId, DEC)).started).toBe(1);
  });

  it("the cap email goes to every member once a month", async () => {
    const { workspaceId } = await signup("u5@example.test", "Notify Co");
    const [other] = await t.adminDb
      .insert(users)
      .values({ name: "Bo", email: "u5b@example.test", passwordHash: "x" })
      .returning({ id: users.id });
    await t.adminDb.insert(memberships).values({ workspaceId, userId: other!.id });
    await setCap(workspaceId, 25);
    t.mailer.sent.length = 0;

    await notifyCapReached(t.app, workspaceId, DEC);
    await notifyCapReached(t.app, workspaceId, DEC);

    expect(t.mailer.sent.map((m) => m.to).sort()).toEqual(["u5@example.test", "u5b@example.test"]);
    for (const m of t.mailer.sent) {
      expect(m.subject).toBe("Notify Co reached this month's limit of 25 candidates");
      expect(m.text).toContain("for December 2026");
      expect(m.text).toContain("The count starts again on 1 January.");
      expect(m.text).toContain("http://localhost:5173/app/candidates");
    }
  });

  it("one failed cap email doesn't stop the others", async () => {
    const { workspaceId } = await signup("u5c@example.test", "Partial Co");
    const [other] = await t.adminDb
      .insert(users)
      .values({ name: "Cy", email: "u5d@example.test", passwordHash: "x" })
      .returning({ id: users.id });
    await t.adminDb.insert(memberships).values({ workspaceId, userId: other!.id });
    await setCap(workspaceId, 25);
    t.mailer.sent.length = 0;
    const real = t.mailer.send.bind(t.mailer);
    t.mailer.send = async (m) => {
      if (m.to === "u5c@example.test") throw Object.assign(new Error(`cannot reach ${m.to}`), { code: "ECONNECTION" });
      return real(m);
    };
    try {
      await notifyCapReached(t.app, workspaceId, DEC);
    } finally {
      t.mailer.send = real;
    }
    expect(t.mailer.sent.map((m) => m.to)).toEqual(["u5d@example.test"]);
  });

  it("invitation emails are limited to ten times the cap", async () => {
    const { workspaceId } = await signup("u6@example.test");
    await setCap(workspaceId, 1);
    for (let i = 0; i < 10; i++) {
      await withWorkspace(t.db, workspaceId, (tx) => countInviteEmail(tx, workspaceId, DEC));
    }
    const text = await rejectionText(withWorkspace(t.db, workspaceId, (tx) => countInviteEmail(tx, workspaceId, DEC)));
    expect(text).toContain(
      "This organization has sent this month's maximum of 10 invitation emails. You can send more from 1 January.",
    );
    await expect(
      withWorkspace(t.db, workspaceId, (tx) => countInviteEmail(tx, workspaceId, DEC)),
    ).rejects.toMatchObject({ status: 429 });
    expect((await usageOf(workspaceId, DEC)).invitesSent).toBe(10);
  });

  it("GET /api/usage returns this month's usage", async () => {
    const { cookie, workspaceId } = await signup("u7@example.test");
    await start(workspaceId);
    const res = await t.app.inject({ method: "GET", url: "/api/usage", headers: { cookie } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      month: new Date(t.clock.now).toISOString().slice(0, 7),
      started: 1,
      cap: 25,
      credits: 0,
      creditsUsed: 0,
      reached: false,
      invitesSent: 0,
      inviteLimit: 250,
    });
    expect((await t.app.inject({ method: "GET", url: "/api/usage" })).statusCode).toBe(401);
  });
});
