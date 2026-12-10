import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { candidates, invitations, projects, usage, users, workspaces } from "../src/db/schema.js";
import { monthOf } from "../src/usage/service.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Row = { line: number; name: string; email: string; projects: string[]; extraTime: string };

const PASSWORD = "correct horse battery";

describe("candidate import", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  let n = 0;
  async function setup(verified = true) {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme Hiring", name: "Ana", email: `imp${++n}@example.com`, password: PASSWORD, acceptDpa: true },
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === "sc_session");
    const { workspaceId, userId } = res.json() as { workspaceId: string; userId: string };
    if (verified) {
      await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
    }
    t.mailer.sent.length = 0;
    return { cookie: `sc_session=${c!.value}`, workspaceId };
  }
  const mkProject = async (workspaceId: string, name: string, extra: Partial<typeof projects.$inferInsert> = {}) => {
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name, assessment: { title: name }, fileName: "q.json", ...extra })
      .returning();
    return p!.id;
  };
  const run = (cookie: string, rows: Row[]) =>
    t.app.inject({ method: "POST", url: "/api/candidates/import", headers: { cookie }, payload: { rows } });
  const row = (line: number, name: string, email: string, projectNames: string[] = [], extraTime = ""): Row => ({
    line,
    name,
    email,
    projects: projectNames,
    extraTime,
  });

  it("imports new candidates and invites them", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    await mkProject(workspaceId, "Frontend");
    const res = await run(cookie, [
      row(2, "Ana Pop", "ana@example.test", ["backend", " FRONTEND "], "25"),
      row(3, "Bob Ion", "bob@example.test", ["Backend"]),
    ]);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      rows: [
        { line: 2, status: "created", errors: [], warnings: [], invited: 2 },
        { line: 3, status: "created", errors: [], warnings: [], invited: 1 },
      ],
    });
    expect(t.mailer.sent).toHaveLength(3);
    const saved = await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId));
    expect(saved.map((c) => [c.name, c.extraTime]).sort()).toEqual([
      ["Ana Pop", 25],
      ["Bob Ion", 0],
    ]);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.workspaceId, workspaceId))).toHaveLength(3);
  });

  it("a repeated email in the file is an error on the later row", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    const res = await run(cookie, [
      row(2, "Ana Pop", "ana@example.test", ["Backend"]),
      row(5, "Ana Again", "Ana@Example.test", ["Backend"]),
    ]);
    expect(res.json().rows).toEqual([
      { line: 2, status: "created", errors: [], warnings: [], invited: 1 },
      { line: 5, status: "error", errors: ["email repeated from line 2"], warnings: [], invited: 0 },
    ]);
    expect(t.mailer.sent).toHaveLength(1);
    expect(await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId))).toHaveLength(1);
  });

  it("an existing candidate is reused and invited", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    await mkProject(workspaceId, "Frontend");
    await run(cookie, [row(2, "Ana Pop", "ana@example.test", ["Backend"], "50")]);
    t.mailer.sent.length = 0;
    const res = await run(cookie, [row(2, "Other Name", "ANA@example.test", ["Backend", "Frontend"], "100")]);
    expect(res.json().rows).toEqual([
      {
        line: 2,
        status: "existing",
        errors: [],
        warnings: ["already a candidate: name and extra time not changed", "already invited to “Backend”"],
        invited: 1,
      },
    ]);
    expect(t.mailer.sent).toHaveLength(1);
    const [c] = await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId));
    expect([c!.name, c!.extraTime]).toEqual(["Ana Pop", 50]);
  });

  it("bad rows are reported and skipped", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    const res = await run(cookie, [
      row(2, "  ", "a@example.test", ["Backend"]),
      row(3, "Bob", "not-an-email", ["Backend"]),
      row(4, "", "", []),
      row(5, "Cy", "cy@example.test", ["Backend"], "30"),
    ]);
    expect(res.json().rows).toEqual([
      { line: 2, status: "error", errors: ["missing name"], warnings: [], invited: 0 },
      { line: 3, status: "error", errors: ["invalid email"], warnings: [], invited: 0 },
      { line: 4, status: "error", errors: ["missing name", "invalid email"], warnings: [], invited: 0 },
      { line: 5, status: "created", errors: [], warnings: ["extra time must be 25, 50 or 100"], invited: 1 },
    ]);
    const saved = await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId));
    expect(saved.map((c) => [c.name, c.extraTime])).toEqual([["Cy", 0]]);
  });

  it("extra time may be written with a percent sign or a plus", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    const res = await run(cookie, [
      row(2, "A", "a@example.test", ["Backend"], "25%"),
      row(3, "B", "b@example.test", ["Backend"], "+50"),
      row(4, "C", "c@example.test", ["Backend"], " 100 % "),
      row(5, "D", "d@example.test", ["Backend"], "30%"),
    ]);
    expect(res.json().rows.map((r: { warnings: string[] }) => r.warnings)).toEqual([
      [],
      [],
      [],
      ["extra time must be 25, 50 or 100"],
    ]);
    const saved = await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId));
    expect(saved.map((c) => [c.name, c.extraTime]).sort()).toEqual([["A", 25], ["B", 50], ["C", 100], ["D", 0]]);
  });

  it("unknown, archived and already-invited projects are warnings", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Old", { archived: true });
    await mkProject(workspaceId, "Empty", { assessment: null, fileName: null });
    await mkProject(workspaceId, "Open");
    const res = await run(cookie, [row(2, "Ana", "ana@example.test", ["Nope", "old", "EMPTY", "Open", "open"])]);
    expect(res.json().rows).toEqual([
      {
        line: 2,
        status: "created",
        errors: [],
        warnings: ["no project “Nope”", "“Old” takes no invitations", "“Empty” takes no invitations"],
        invited: 1,
      },
    ]);
    expect(t.mailer.sent).toHaveLength(1);
  });

  it("more than 500 rows is refused", async () => {
    const { cookie } = await setup();
    const rows = Array.from({ length: 501 }, (_, i) => row(i + 2, "X", `x${i}@example.test`));
    expect((await run(cookie, rows)).statusCode).toBe(400);
    expect((await run(cookie, [])).statusCode).toBe(400);
    expect(t.mailer.sent).toHaveLength(0);
  });

  it("an unverified email is refused before any row is processed", async () => {
    const { cookie, workspaceId } = await setup(false);
    const res = await run(cookie, [row(2, "Ana", "ana@example.test")]);
    expect(res.statusCode).toBe(403);
    expect(await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId))).toHaveLength(0);
  });

  it("stops inviting at the monthly email limit and reports the rest", async () => {
    const { cookie, workspaceId } = await setup();
    await mkProject(workspaceId, "Backend");
    await mkProject(workspaceId, "Frontend");
    await t.adminDb.update(workspaces).set({ monthlyCap: 1 }).where(eq(workspaces.id, workspaceId));
    await t.adminDb.insert(usage).values({ workspaceId, month: monthOf(t.clock.now), invitesSent: 9 });
    const res = await run(cookie, [
      row(2, "Ana", "ana@example.test", ["Backend", "Frontend"]),
      row(3, "Bob", "bob@example.test", ["Backend"]),
      row(4, "", "x@example.test"),
    ]);
    const next = new Date(Date.UTC(new Date(t.clock.now).getUTCFullYear(), new Date(t.clock.now).getUTCMonth() + 1, 1));
    const nextName = next.toLocaleString("en", { month: "long", timeZone: "UTC" });
    const message = `This workspace has sent this month's maximum of 10 invitation emails. You can send more from 1 ${nextName}.`;
    expect(res.statusCode).toBe(200);
    expect(res.json().rows).toEqual([
      { line: 2, status: "created", errors: [], warnings: [message], invited: 1 },
      { line: 3, status: "error", errors: [message], warnings: [], invited: 0 },
      { line: 4, status: "error", errors: ["missing name"], warnings: [], invited: 0 },
    ]);
    expect(t.mailer.sent).toHaveLength(1);
    const saved = await t.adminDb.select().from(candidates).where(eq(candidates.workspaceId, workspaceId));
    expect(saved.map((c) => c.name)).toEqual(["Ana"]);
  });
});
