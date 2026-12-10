import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { asc, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { platformEvents } from "../src/db/schema.js";

describe("migration 0013_platform_events", () => {
  const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
  const rlsSql = readFileSync(fileURLToPath(new URL("../src/db/rls.sql", import.meta.url)), "utf8");

  it("backfills the last 3 months of sign-ups, projects and candidates, with no candidate data", async () => {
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
      // The schema before platform events: every migration up to 0012, then rls.sql as provisioning ran it.
      cpSync(migrationsFolder, before, { recursive: true });
      const journalPath = join(before, "meta", "_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
      for (const e of journal.entries.filter((e) => e.tag >= "0013")) rmSync(join(before, `${e.tag}.sql`));
      journal.entries = journal.entries.filter((e) => e.tag < "0013");
      writeFileSync(journalPath, JSON.stringify(journal));
      await migrate(ownerDb, { migrationsFolder: before });
      await ownerDb.execute(sql.raw(rlsSql.split(";\n").filter((stmt) => !stmt.includes("platform_events") && !stmt.includes("company_invitations") && !stmt.includes("referral")).join(";\n")));
      const ws = "00000000-0000-4000-8000-0000000000aa";
      const old = "00000000-0000-4000-8000-0000000000bb";
      await ownerDb.execute(sql.raw(`
        INSERT INTO users (id, name, email, password_hash) VALUES
          ('00000000-0000-4000-8000-000000000001', 'Olga', 'olga@northwind.example', 'x');
        SET app.workspace_id = '${ws}';
        INSERT INTO workspaces (id, name, created_at) VALUES ('${ws}', 'Northwind', now() - interval '2 days');
        INSERT INTO memberships (workspace_id, user_id, is_owner) VALUES ('${ws}', '00000000-0000-4000-8000-000000000001', true);
        INSERT INTO projects (workspace_id, name, created_at) VALUES ('${ws}', 'Night Nurse', now() - interval '1 day');
        INSERT INTO candidates (workspace_id, name, email, created_at) VALUES ('${ws}', 'Zelda Quill', 'zelda@example.test', now());
        SET app.workspace_id = '${old}';
        INSERT INTO workspaces (id, name, created_at) VALUES ('${old}', 'Long Ago', now() - interval '4 months');
        RESET app.workspace_id;
      `));

      await migrate(ownerDb, { migrationsFolder });
      await ownerDb.execute(sql.raw(rlsSql));

      const superMig = new URL(container.getConnectionUri());
      superMig.pathname = "/mig";
      const readDb = createDb(superMig.toString());
      try {
        const rows = await readDb.select().from(platformEvents).orderBy(asc(platformEvents.at));
        expect(rows.map((r) => [r.kind, r.workspaceId, r.projectName])).toEqual([
          ["account.signed_up", ws, null],
          ["project.created", ws, "Night Nurse"],
          ["candidate.added", ws, null],
        ]);
        expect(rows[0]!.userId).toBe("00000000-0000-4000-8000-000000000001");
        expect(JSON.stringify(rows)).not.toMatch(/Zelda|zelda/);
        // rls.sql forced the tables again.
        const forced = await readDb.execute<{ relname: string }>(
          sql.raw("SELECT relname FROM pg_class WHERE relname IN ('workspaces','memberships','projects','candidates','platform_events') AND relforcerowsecurity"),
        );
        expect(forced.map((r) => r.relname).sort()).toEqual(["candidates", "memberships", "platform_events", "projects", "workspaces"]);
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
