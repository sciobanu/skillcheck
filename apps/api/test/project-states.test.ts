import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db/client.js";
import { candidates, invitations, projects } from "../src/db/schema.js";
import { RESTORE_DAYS } from "../src/projects/states.js";
import { testApp } from "./helpers/app.js";
import { supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;
const PASSWORD = "correct horse battery";
const DAY = 24 * 3600 * 1000;
const NOT_ADMIN = { error: "Only admins can do this." };
const NOT_FOUND = { error: "Project not found." };
const ARCHIVED = { error: "This project is archived. Reactivate it to make changes." };
const ACTIONS = ["activate", "suspend", "resume", "archive", "reactivate", "delete", "restore"] as const;

describe("project states", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;
  const kit = takeKit(() => t);

  let n = 0;
  /** An organization with its owner (verified) and one member. */
  async function org() {
    const i = ++n;
    const email = `state-owner${i}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Northwind",
      name: "Olga",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    expect((await call("POST", "/api/auth/verify", cookieOf(res), { token: tokenIn(lastMailTo(email).text) })).statusCode).toBe(200);
    const owner = { cookie: cookieOf(res), email, ...(res.json() as { userId: string; workspaceId: string }) };
    const to = `state-member${i}@example.com`;
    expect((await call("POST", "/api/members/invite", owner.cookie, { email: to })).statusCode).toBe(201);
    const acc = await call("POST", "/api/members/accept", undefined, { token: tokenIn(lastMailTo(to).text), name: "Mark", password: PASSWORD });
    expect(acc.statusCode).toBe(200);
    return { owner, member: { cookie: cookieOf(acc) } };
  }
  const create = async (cookie: string, name = "Support") => {
    const res = await call("POST", "/api/projects", cookie, { name });
    expect(res.statusCode).toBe(201);
    return res.json() as { id: string; status: string };
  };
  const upload = (cookie: string, id: string) =>
    call("PUT", `/api/projects/${id}/assessment`, cookie, { fileName: "support.json", assessment: supportFile });
  const act = (cookie: string, id: string, action: string) => call("POST", `/api/projects/${id}/status`, cookie, { action });
  const statusOf = async (id: string) => (await t.adminDb.select().from(projects).where(eq(projects.id, id)))[0]!;
  /** A project with a file, moved to the given state through the API. */
  async function project(cookie: string, path: string[] = []) {
    const p = await create(cookie);
    expect((await upload(cookie, p.id)).statusCode).toBe(200);
    for (const action of path) expect((await act(cookie, p.id, action)).statusCode, action).toBe(200);
    return p.id;
  }

  it("new project is draft", async () => {
    const o = await org();
    const p = await create(o.owner.cookie);
    expect(p).toMatchObject({ status: "draft", statusChangedAt: t.clock.now, suspendedAt: null, deletedAt: null });
    expect(p).not.toHaveProperty("archived");
  });

  it("upload makes a draft ready", async () => {
    const o = await org();
    const p = await create(o.owner.cookie);
    t.clock.now += 1000;
    const res = await upload(o.owner.cookie, p.id);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ready", statusChangedAt: t.clock.now });
    // An upload on an active project leaves it active.
    expect((await act(o.owner.cookie, p.id, "activate")).json().status).toBe("active");
    expect((await upload(o.owner.cookie, p.id)).json().status).toBe("active");
  });

  it("template project starts ready", async () => {
    const o = await org();
    const res = await call("POST", "/api/projects/from-template", o.owner.cookie, { templateId: "customer-support" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ status: "ready", statusChangedAt: t.clock.now });
  });

  it("duplicate of a project with a file is ready, without a file draft", async () => {
    const o = await org();
    const withFile = await project(o.owner.cookie, ["activate"]);
    const empty = await create(o.owner.cookie);
    t.clock.now += 1000;
    const a = (await call("POST", `/api/projects/${withFile}/duplicate`, o.owner.cookie)).json();
    expect(a).toMatchObject({ status: "ready", statusChangedAt: t.clock.now, deletedAt: null });
    const b = (await call("POST", `/api/projects/${empty.id}/duplicate`, o.owner.cookie)).json();
    expect(b).toMatchObject({ status: "draft", statusChangedAt: t.clock.now });
  });

  it("admin activates, suspends, resumes, archives, reactivates", async () => {
    const o = await org();
    const id = await project(o.owner.cookie);
    const steps: Array<[string, string]> = [
      ["activate", "active"],
      ["suspend", "suspended"],
      ["resume", "active"],
      ["archive", "archived"],
      ["reactivate", "active"],
      ["suspend", "suspended"],
      ["archive", "archived"],
    ];
    for (const [action, status] of steps) {
      t.clock.now += 1000;
      const res = await act(o.owner.cookie, id, action);
      expect(res.statusCode, action).toBe(200);
      expect(res.json(), action).toMatchObject({ id, status, statusChangedAt: t.clock.now });
      expect(res.json().suspendedAt, action).toBe(status === "suspended" ? t.clock.now : null);
    }
    // The wrong transitions are refused with their message.
    const draft = (await create(o.owner.cookie)).id;
    const refused: Array<[string, string, string]> = [
      [draft, "activate", "Upload an assessment first."],
      [draft, "suspend", "Only an active project can be suspended."],
      [draft, "resume", "Only a suspended project can be resumed."],
      [draft, "archive", "Only an active or suspended project can be archived."],
      [draft, "reactivate", "Only an archived project can be reactivated."],
      [draft, "restore", "Only a deleted project can be restored."],
      [id, "activate", "Only a ready project can be activated."],
    ];
    for (const [pid, action, error] of refused) {
      const res = await act(o.owner.cookie, pid, action);
      expect(res.statusCode, action).toBe(409);
      expect(res.json(), action).toEqual({ error });
    }
    expect((await act(o.owner.cookie, id, "nope")).statusCode).toBe(400);
  });

  it("a draft that has an assessment activates as if ready", async () => {
    // The previous revision can still write draft rows with a file during a deploy.
    const o = await org();
    const id = await project(o.owner.cookie);
    await t.adminDb.update(projects).set({ status: "draft" }).where(eq(projects.id, id));
    t.clock.now += 1000;
    const res = await act(o.owner.cookie, id, "activate");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id, status: "active", statusChangedAt: t.clock.now });
  });

  it("delete from active is refused", async () => {
    const o = await org();
    const id = await project(o.owner.cookie, ["activate"]);
    for (const res of [await act(o.owner.cookie, id, "delete"), await call("DELETE", `/api/projects/${id}`, o.owner.cookie)]) {
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ error: "Suspend or archive the project first." });
    }
    expect((await statusOf(id)).status).toBe("active");
  });

  it("delete then restore returns the previous state", async () => {
    const o = await org();
    const cases: Array<[string[], string]> = [
      [[], "ready"],
      [["activate", "suspend"], "suspended"],
      [["activate", "archive"], "archived"],
    ];
    for (const [path, before] of cases) {
      const id = await project(o.owner.cookie, path);
      t.clock.now += 1000;
      const deleted = await act(o.owner.cookie, id, "delete");
      expect(deleted.statusCode).toBe(200);
      expect(deleted.json()).toMatchObject({ status: "deleted", deletedAt: t.clock.now, statusChangedAt: t.clock.now });
      expect((await statusOf(id)).statusBeforeDelete).toBe(before);
      const again = await act(o.owner.cookie, id, "delete");
      expect(again.statusCode).toBe(409);
      expect(again.json()).toEqual({ error: "This project is already deleted." });
      t.clock.now += 1000;
      const restored = await act(o.owner.cookie, id, "restore");
      expect(restored.statusCode).toBe(200);
      expect(restored.json()).toMatchObject({ status: before, deletedAt: null, statusChangedAt: t.clock.now });
      expect((await statusOf(id)).statusBeforeDelete).toBeNull();
    }
    // A draft project goes through the old DELETE route too and comes back as a draft.
    const draft = (await create(o.owner.cookie)).id;
    expect((await call("DELETE", `/api/projects/${draft}`, o.owner.cookie)).statusCode).toBe(204);
    expect((await statusOf(draft)).status).toBe("deleted");
    expect((await act(o.owner.cookie, draft, "restore")).json().status).toBe("draft");
  });

  it("restore after 30 days is refused", async () => {
    expect(RESTORE_DAYS).toBe(30);
    const o = await org();
    const early = await project(o.owner.cookie);
    const late = await project(o.owner.cookie);
    expect((await act(o.owner.cookie, early, "delete")).statusCode).toBe(200);
    expect((await act(o.owner.cookie, late, "delete")).statusCode).toBe(200);
    t.clock.now += 30 * DAY - 1;
    // The 30-day session has run out by now too: sign in again.
    const signin = await call("POST", "/api/auth/signin", undefined, { email: o.owner.email, password: PASSWORD });
    expect(signin.statusCode).toBe(200);
    const cookie = cookieOf(signin);
    expect((await act(cookie, early, "restore")).statusCode).toBe(200);
    t.clock.now += 1;
    const res = await act(cookie, late, "restore");
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This project can no longer be restored." });
    expect((await statusOf(late)).status).toBe("deleted");
  });

  it("member gets 403 on every action and on DELETE", async () => {
    const o = await org();
    const ids = {
      ready: await project(o.owner.cookie),
      active: await project(o.owner.cookie, ["activate"]),
      suspended: await project(o.owner.cookie, ["activate", "suspend"]),
      archived: await project(o.owner.cookie, ["activate", "archive"]),
      deleted: await project(o.owner.cookie, ["delete"]),
    };
    const before = await t.adminDb.select().from(projects).orderBy(projects.id);
    for (const id of Object.values(ids)) {
      for (const action of ACTIONS) {
        const res = await act(o.member.cookie, id, action);
        expect(res.statusCode, action).toBe(403);
        expect(res.json(), action).toEqual(NOT_ADMIN);
      }
      const del = await call("DELETE", `/api/projects/${id}`, o.member.cookie);
      expect(del.statusCode).toBe(403);
      expect(del.json()).toEqual(NOT_ADMIN);
    }
    expect(await t.adminDb.select().from(projects).orderBy(projects.id)).toEqual(before);
  });

  it("archived project refuses edits, uploads and question edits", async () => {
    const o = await org();
    const id = await project(o.owner.cookie, ["activate", "archive"]);
    const q = supportFile.sections[0]!.questions[0]!;
    for (const res of [
      await call("PATCH", `/api/projects/${id}`, o.owner.cookie, { name: "Renamed" }),
      await upload(o.owner.cookie, id),
      await call("PUT", `/api/projects/${id}/questions/${q.id}`, o.owner.cookie, {
        title: "Edited",
        type: q.type,
        options: q.options,
        correctAnswers: q.correctAnswers,
        points: q.points,
      }),
    ]) {
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual(ARCHIVED);
    }
    expect((await statusOf(id)).name).toBe("Support");
    // Reading it still works.
    expect((await call("GET", `/api/projects/${id}`, o.owner.cookie)).statusCode).toBe(200);
    expect((await call("GET", `/api/projects/${id}/evaluations`, o.owner.cookie)).statusCode).toBe(200);
  });

  it("deleted project is 404 on GET and evaluations", async () => {
    const o = await org();
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId: o.owner.workspaceId, name: "Support", assessment: supportFile, fileName: "q.json", status: "active" })
      .returning();
    const inv = await kit.invite(o.owner.workspaceId, p!.id);
    const begun = await kit.begin(inv.token);
    expect(begun.statusCode).toBe(201);
    const attemptId = begun.json().attemptId as string;
    expect((await call("GET", `/api/evaluations/${attemptId}`, o.owner.cookie)).statusCode).toBe(200);

    expect((await act(o.owner.cookie, p!.id, "suspend")).statusCode).toBe(200);
    expect((await act(o.owner.cookie, p!.id, "delete")).statusCode).toBe(200);
    const q = supportFile.sections[0]!.questions[0]!;
    for (const res of [
      await call("GET", `/api/projects/${p!.id}`, o.owner.cookie),
      await call("PATCH", `/api/projects/${p!.id}`, o.owner.cookie, { name: "x" }),
      await call("POST", `/api/projects/${p!.id}/duplicate`, o.owner.cookie),
      await upload(o.owner.cookie, p!.id),
      await call("PUT", `/api/projects/${p!.id}/questions/${q.id}`, o.owner.cookie, {
        title: "Edited",
        type: q.type,
        options: q.options,
        correctAnswers: q.correctAnswers,
        points: q.points,
      }),
      await call("GET", `/api/projects/${p!.id}/evaluations`, o.owner.cookie),
    ]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual(NOT_FOUND);
    }
    const detail = await call("GET", `/api/evaluations/${attemptId}`, o.owner.cookie);
    expect(detail.statusCode).toBe(404);
    const review = await call("PUT", `/api/evaluations/${attemptId}/review`, o.owner.cookie, { decision: "advance", note: "" });
    expect(review.statusCode).toBe(404);
  });

  it("list includes deleted projects with deletedAt and candidateCount", async () => {
    const o = await org();
    const kept = await project(o.owner.cookie, ["activate"]);
    t.clock.now += 1000;
    const gone = await project(o.owner.cookie);
    const created = t.clock.now;
    for (const [pid, count] of [
      [kept, 2],
      [gone, 1],
    ] as const) {
      for (let i = 0; i < count; i++) {
        const [c] = await t.adminDb
          .insert(candidates)
          .values({ workspaceId: o.owner.workspaceId, name: "Bea Lane", email: `count-${pid}-${i}@example.test` })
          .returning();
        await t.adminDb
          .insert(invitations)
          .values({ workspaceId: o.owner.workspaceId, projectId: pid, candidateId: c!.id, expiresAt: new Date(t.clock.now + DAY) });
      }
    }
    t.clock.now += 1000;
    expect((await act(o.owner.cookie, gone, "delete")).statusCode).toBe(200);
    const list = (await call("GET", "/api/projects", o.owner.cookie)).json() as Array<Record<string, unknown>>;
    expect(list.map((x) => x.id)).toEqual([gone, kept]);
    expect(list[0]).toMatchObject({
      status: "deleted",
      deletedAt: t.clock.now,
      statusChangedAt: t.clock.now,
      candidateCount: 1,
      createdAt: created,
      lastChangeAt: t.clock.now,
    });
    expect(list[0]).not.toHaveProperty("archived");
    expect(list[1]).toMatchObject({ status: "active", deletedAt: null, candidateCount: 2 });
    // The member sees the same list.
    expect((await call("GET", "/api/projects", o.member.cookie)).json()).toEqual(list);
  });

  it("archived column stays in sync", async () => {
    const o = await org();
    const id = await project(o.owner.cookie);
    expect((await statusOf(id)).archived).toBe(false);
    const steps: Array<[string, boolean]> = [
      ["activate", false],
      ["suspend", true],
      ["resume", false],
      ["archive", true],
      ["reactivate", false],
      ["suspend", true],
      ["delete", true],
      ["restore", true],
      ["resume", false],
    ];
    for (const [action, archived] of steps) {
      expect((await act(o.owner.cookie, id, action)).statusCode, action).toBe(200);
      expect((await statusOf(id)).archived, action).toBe(archived);
    }
  });

  it("PATCH no longer takes archived", async () => {
    const o = await org();
    const id = await project(o.owner.cookie);
    const res = await call("PATCH", `/api/projects/${id}`, o.owner.cookie, { name: "Renamed", archived: true });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: "Renamed", status: "ready" });
    expect((await statusOf(id)).archived).toBe(false);
  });
});

describe("migration 0011_project_status", () => {
  const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
  const rlsSql = readFileSync(fileURLToPath(new URL("../src/db/rls.sql", import.meta.url)), "utf8");

  it("migration classifies existing projects", async () => {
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
      // The schema as it was before project states: every migration up to 0010, then rls.sql as provisioning ran it.
      cpSync(migrationsFolder, before, { recursive: true });
      const journalPath = join(before, "meta", "_journal.json");
      const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: Array<{ tag: string }> };
      for (const e of journal.entries.filter((e) => e.tag >= "0011")) rmSync(join(before, `${e.tag}.sql`));
      journal.entries = journal.entries.filter((e) => e.tag < "0011");
      writeFileSync(journalPath, JSON.stringify(journal));
      await migrate(ownerDb, { migrationsFolder: before });
      // platform_events comes later (0013): leave its statements out.
      await ownerDb.execute(sql.raw(rlsSql.split(";\n").filter((stmt) => !stmt.includes("platform_events") && !stmt.includes("company_invitations") && !stmt.includes("referral")).join(";\n")));
      await ownerDb.execute(sql.raw(`
        SET app.workspace_id = '00000000-0000-4000-8000-0000000000aa';
        INSERT INTO workspaces (id, name) VALUES ('00000000-0000-4000-8000-0000000000aa', 'Northwind');
        INSERT INTO projects (id, workspace_id, name, archived, assessment, created_at) VALUES
          ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-0000000000aa', 'Old', true, NULL, '2026-01-01T00:00:00Z'),
          ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-0000000000aa', 'Old with file', true, '{}', '2026-01-02T00:00:00Z'),
          ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-0000000000aa', 'Live', false, '{}', '2026-01-03T00:00:00Z'),
          ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-0000000000aa', 'Empty', false, NULL, '2026-01-04T00:00:00Z');
        RESET app.workspace_id;
      `));

      await migrate(ownerDb, { migrationsFolder });
      await ownerDb.execute(sql.raw(rlsSql));

      const superMig = new URL(container.getConnectionUri());
      superMig.pathname = "/mig";
      const readDb = createDb(superMig.toString());
      try {
        const rows = await readDb
          .select({
            name: projects.name,
            status: projects.status,
            statusChangedAt: projects.statusChangedAt,
            createdAt: projects.createdAt,
            deletedAt: projects.deletedAt,
          })
          .from(projects)
          .orderBy(projects.id);
        expect(rows.map((r) => [r.name, r.status])).toEqual([
          ["Old", "archived"],
          ["Old with file", "archived"],
          ["Live", "active"],
          ["Empty", "draft"],
        ]);
        for (const r of rows) {
          expect(r.statusChangedAt).toEqual(r.createdAt);
          expect(r.deletedAt).toBeNull();
        }
        // The CHECK keeps the six states.
        await expect(
          readDb.execute(sql.raw("UPDATE projects SET status = 'paused' WHERE name = 'Live'")),
        ).rejects.toThrow();
        // The state before delete is one of the five others, never deleted itself.
        await expect(
          readDb.execute(sql.raw("UPDATE projects SET status_before_delete = 'deleted' WHERE name = 'Live'")),
        ).rejects.toThrow();
        await readDb.execute(sql.raw("UPDATE projects SET status_before_delete = 'archived' WHERE name = 'Live'"));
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
