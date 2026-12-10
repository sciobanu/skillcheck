import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { and, eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { memberships } from "../src/db/schema.js";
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

describe("owner, admin and member roles", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;

  let n = 0;
  /** An organization with its owner, one admin and two members. */
  async function org() {
    const i = ++n;
    const email = `role-owner${i}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Northwind",
      name: "Olga",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    expect((await call("POST", "/api/auth/verify", cookieOf(res), { token: tokenIn(lastMailTo(email).text) })).statusCode).toBe(200);
    const owner = { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
    const join = async (who: string) => {
      const to = `role-${who}${i}@example.com`;
      expect((await call("POST", "/api/members/invite", owner.cookie, { email: to })).statusCode).toBe(201);
      const acc = await call("POST", "/api/members/accept", undefined, {
        token: tokenIn(lastMailTo(to).text),
        name: who,
        password: PASSWORD,
      });
      expect(acc.statusCode).toBe(200);
      const cookie = cookieOf(acc);
      return { cookie, userId: (await call("GET", "/api/me", cookie)).json().user.id as string };
    };
    const admin = await join("admin");
    expect((await call("PATCH", `/api/members/${admin.userId}`, owner.cookie, { role: "admin" })).statusCode).toBe(204);
    return { owner, admin, admin2: await join("admin2"), member: await join("member"), member2: await join("member2") };
  }
  const roleOf = async (workspaceId: string, userId: string) => {
    const [row] = await t.adminDb
      .select({ role: memberships.role, isOwner: memberships.isOwner })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
    return row;
  };

  it("member cannot change settings (403)", async () => {
    const o = await org();
    for (const res of [
      await call("PATCH", "/api/settings", o.member.cookie, { name: "Hijacked" }),
      await call("PUT", "/api/settings/logo", o.member.cookie, { dataUrl: "data:image/png;base64,AAAA", width: 10, height: 10 }),
      await call("DELETE", "/api/settings/logo", o.member.cookie),
    ]) {
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(NOT_ADMIN);
    }
    expect((await call("GET", "/api/settings", o.member.cookie)).json()).toMatchObject({ name: "Northwind", role: "member" });
    // Their own notification switch stays theirs.
    expect((await call("PUT", "/api/settings/notifications", o.member.cookie, { submissions: false })).statusCode).toBe(200);
  });

  it("admin can change settings", async () => {
    const o = await org();
    const res = await call("PATCH", "/api/settings", o.admin.cookie, { name: "Northwind Labs", retentionMonths: 3 });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: "Northwind Labs", retentionMonths: 3, isOwner: false, role: "admin" });
    expect((await call("DELETE", "/api/settings/logo", o.admin.cookie)).statusCode).toBe(200);
  });

  it("admin can remove a member and another admin", async () => {
    const o = await org();
    expect((await call("PATCH", `/api/members/${o.admin2.userId}`, o.admin.cookie, { role: "admin" })).statusCode).toBe(204);
    expect((await call("DELETE", `/api/members/${o.member.userId}`, o.admin.cookie)).statusCode).toBe(204);
    expect((await call("DELETE", `/api/members/${o.admin2.userId}`, o.admin.cookie)).statusCode).toBe(204);
    expect(await roleOf(o.owner.workspaceId, o.member.userId)).toBeUndefined();
    expect(await roleOf(o.owner.workspaceId, o.admin2.userId)).toBeUndefined();
  });

  it("admin cannot remove or change the owner (403)", async () => {
    const o = await org();
    const rm = await call("DELETE", `/api/members/${o.owner.userId}`, o.admin.cookie);
    expect(rm.statusCode).toBe(403);
    expect(rm.json()).toEqual({ error: "The owner can't be removed. Hand over ownership first." });
    // Owner-only actions stay with the owner.
    const handover = await call("POST", "/api/workspaces/owner", o.admin.cookie, { userId: o.admin.userId, password: PASSWORD });
    expect(handover.statusCode).toBe(403);
    expect(handover.json()).toEqual({ error: "Only the owner can do this." });
    const del = await call("DELETE", "/api/workspaces/current", o.admin.cookie, { confirmName: "Northwind", password: PASSWORD });
    expect(del.statusCode).toBe(403);
    expect(del.json()).toEqual({ error: "Only the owner can do this." });
    // A role change on the owner is refused for anybody.
    const patch = await call("PATCH", `/api/members/${o.owner.userId}`, o.admin.cookie, { role: "member" });
    expect(patch.statusCode).toBe(400);
    expect(patch.json()).toEqual({ error: "The owner's role can't be changed." });
    expect(await roleOf(o.owner.workspaceId, o.owner.userId)).toMatchObject({ isOwner: true });
  });

  it("owner cannot change own role (400 \"The owner's role can't be changed.\")", async () => {
    const o = await org();
    const res = await call("PATCH", `/api/members/${o.owner.userId}`, o.owner.cookie, { role: "admin" });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "The owner's role can't be changed." });
  });

  it("member cannot PATCH roles (403)", async () => {
    const o = await org();
    for (const [target, role] of [
      [o.member2.userId, "admin"],
      [o.member.userId, "admin"],
      [o.admin.userId, "member"],
      [o.owner.userId, "member"],
    ] as const) {
      const res = await call("PATCH", `/api/members/${target}`, o.member.cookie, { role });
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual(NOT_ADMIN);
    }
    expect((await roleOf(o.owner.workspaceId, o.member.userId))?.role).toBe("member");
    expect((await roleOf(o.owner.workspaceId, o.admin.userId))?.role).toBe("admin");
    // Nor remove anybody else; leaving stays open.
    const rm = await call("DELETE", `/api/members/${o.member2.userId}`, o.member.cookie);
    expect(rm.statusCode).toBe(403);
    expect(rm.json()).toEqual(NOT_ADMIN);
    expect((await call("DELETE", `/api/members/${o.member.userId}`, o.member.cookie)).statusCode).toBe(204);
  });

  it("admins and the owner change roles of admins and members", async () => {
    const o = await org();
    expect((await call("PATCH", `/api/members/${o.member.userId}`, o.admin.cookie, { role: "admin" })).statusCode).toBe(204);
    expect((await roleOf(o.owner.workspaceId, o.member.userId))?.role).toBe("admin");
    expect((await call("PATCH", `/api/members/${o.member.userId}`, o.owner.cookie, { role: "member" })).statusCode).toBe(204);
    expect((await roleOf(o.owner.workspaceId, o.member.userId))?.role).toBe("member");
    expect((await call("PATCH", `/api/members/${o.member2.userId}`, o.owner.cookie, { role: "owner" })).statusCode).toBe(400);
    const stranger = await call("PATCH", "/api/members/00000000-0000-4000-8000-000000000000", o.owner.cookie, { role: "admin" });
    expect(stranger.statusCode).toBe(404);
    expect(stranger.json()).toEqual({ error: "Member not found." });
    // An admin steps down; from then on they are a member.
    expect((await call("PATCH", `/api/members/${o.admin.userId}`, o.admin.cookie, { role: "member" })).statusCode).toBe(204);
    expect((await call("PATCH", "/api/settings", o.admin.cookie, { name: "X" })).statusCode).toBe(403);
  });

  it("handover makes the previous owner admin and leaves one owner", async () => {
    const o = await org();
    expect((await call("POST", "/api/workspaces/owner", o.owner.cookie, { userId: o.member.userId, password: PASSWORD })).statusCode).toBe(200);
    const rows = await t.adminDb.select().from(memberships).where(eq(memberships.workspaceId, o.owner.workspaceId));
    expect(rows.filter((r) => r.isOwner).map((r) => r.userId)).toEqual([o.member.userId]);
    const list = (await call("GET", "/api/members", o.member.cookie)).json() as Array<{ userId: string; role: string }>;
    expect(list.find((m) => m.userId === o.member.userId)?.role).toBe("owner");
    expect(list.find((m) => m.userId === o.owner.userId)?.role).toBe("admin");
    // The former owner keeps admin rights, not owner rights.
    expect((await call("PATCH", "/api/settings", o.owner.cookie, { name: "Still Admin" })).statusCode).toBe(200);
    const del = await call("DELETE", "/api/workspaces/current", o.owner.cookie, { confirmName: "Still Admin", password: PASSWORD });
    expect(del.statusCode).toBe(403);
  });

  it("listMembers returns role and joinedAt", async () => {
    const o = await org();
    const res = await call("GET", "/api/members", o.member.cookie);
    expect(res.statusCode).toBe(200);
    const list = res.json() as Array<{ userId: string; role: string; joinedAt: string }>;
    expect(list.map((m) => [m.userId, m.role])).toEqual([
      [o.owner.userId, "owner"],
      [o.admin.userId, "admin"],
      [o.admin2.userId, "member"],
      [o.member.userId, "member"],
      [o.member2.userId, "member"],
    ]);
    for (const m of list) {
      expect(m.joinedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    }
    expect(list[0]).toMatchObject({ name: "Olga", email: `role-owner${n}@example.com` });
  });

  it("/api/me returns role per organization", async () => {
    const o = await org();
    const roles = async (cookie: string) =>
      (await call("GET", "/api/me", cookie)).json().workspaces.map((w: { id: string; role: string }) => [w.id, w.role]);
    expect(await roles(o.owner.cookie)).toEqual([[o.owner.workspaceId, "owner"]]);
    expect(await roles(o.admin.cookie)).toEqual([[o.owner.workspaceId, "admin"]]);
    expect(await roles(o.member.cookie)).toEqual([[o.owner.workspaceId, "member"]]);
  });
});

describe("migration 0009_member_roles", () => {
  const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
  const rlsSql = readFileSync(fileURLToPath(new URL("../src/db/rls.sql", import.meta.url)), "utf8");

  it("migration makes existing non-owners admin", async () => {
    const container = await new PostgreSqlContainer("postgres:16").start();
    // Migrations run as the tables' owner, which FORCE ROW LEVEL SECURITY holds to the policies (a superuser is not).
    const superDb = createDb(container.getConnectionUri());
    await superDb.execute(sql.raw("CREATE ROLE mig_owner LOGIN PASSWORD 'mig-test-only'"));
    await superDb.execute(sql.raw("CREATE ROLE skillcheck_app LOGIN NOBYPASSRLS"));
    await superDb.execute(sql.raw("CREATE DATABASE mig OWNER mig_owner"));
    const url = new URL(container.getConnectionUri());
    url.username = "mig_owner";
    url.password = "mig-test-only";
    url.pathname = "/mig";
    const ownerDb = createDb(url.toString());
    const before = mkdtempSync(join(tmpdir(), "vettora-mig-"));
    try {
      // The schema as it was before roles: every migration up to 0008, then rls.sql as provisioning ran it then
      // (without the later tables' statements).
      cpSync(migrationsFolder, before, { recursive: true });
      const journalPath = join(before, "meta", "_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
      for (const e of journal.entries.filter((e) => e.tag >= "0009")) rmSync(join(before, `${e.tag}.sql`));
      journal.entries = journal.entries.filter((e) => e.tag < "0009");
      writeFileSync(journalPath, JSON.stringify(journal));
      await migrate(ownerDb, { migrationsFolder: before });
      await ownerDb.execute(sql.raw(`
        INSERT INTO users (id, name, email, password_hash) VALUES
          ('00000000-0000-4000-8000-000000000001', 'Olga', 'olga@northwind.example', 'x'),
          ('00000000-0000-4000-8000-000000000002', 'Mark', 'mark@northwind.example', 'x');
        INSERT INTO workspaces (id, name) VALUES ('00000000-0000-4000-8000-0000000000aa', 'Northwind');
        INSERT INTO memberships (workspace_id, user_id, is_owner) VALUES
          ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000001', true),
          ('00000000-0000-4000-8000-0000000000aa', '00000000-0000-4000-8000-000000000002', false);
      `));
      await ownerDb.execute(
        sql.raw(rlsSql.split(";\n").filter((stmt) => !stmt.includes("member_invitations") && !stmt.includes("platform_events") && !stmt.includes("company_invitations") && !stmt.includes("referral")).join(";\n")),
      );

      await migrate(ownerDb, { migrationsFolder });
      await ownerDb.execute(sql.raw(rlsSql));

      const superMig = new URL(container.getConnectionUri());
      superMig.pathname = "/mig";
      const readDb = createDb(superMig.toString());
      try {
        const rows = await readDb
          .select({ userId: memberships.userId, isOwner: memberships.isOwner, role: memberships.role })
          .from(memberships)
          .orderBy(memberships.userId);
        // The owner's stored role is ignored; every other existing member becomes an admin.
        expect(rows).toEqual([
          { userId: "00000000-0000-4000-8000-000000000001", isOwner: true, role: "member" },
          { userId: "00000000-0000-4000-8000-000000000002", isOwner: false, role: "admin" },
        ]);
      } finally {
        await readDb.$client.end();
      }
    } finally {
      rmSync(before, { recursive: true, force: true });
      await ownerDb.$client.end();
      await superDb.$client.end();
      await container.stop();
    }
  }, 120_000);
});
