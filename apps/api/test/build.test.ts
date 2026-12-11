import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const apiDir = fileURLToPath(new URL("..", import.meta.url));
// Local-only throwaway password for the container's skillcheck_app role.
const APP_PASSWORD = "app-test-only";

describe("production build", () => {
  let outDir: string;
  let container: StartedPostgreSqlContainer;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), "skillcheck-build-"));
    execFileSync("pnpm", ["exec", "tsx", "build.ts", outDir], { cwd: apiDir, stdio: "pipe" });
    container = await new PostgreSqlContainer("postgres:16").start();
  });

  afterAll(async () => {
    await container?.stop();
    rmSync(outDir, { recursive: true, force: true });
  });

  function runMigrate(adminPassword: string) {
    return spawnSync("node", [join(outDir, "migrate.js")], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        DB_HOST: container.getHost(),
        DB_PORT: String(container.getPort()),
        DB_NAME: container.getDatabase(),
        DB_ADMIN_USER: container.getUsername(),
        DB_ADMIN_PASSWORD: adminPassword,
        DB_PASSWORD: APP_PASSWORD,
      },
    });
  }

  it("bundles server, migrate and sweep with the migrations next to them", () => {
    for (const file of ["server.js", "migrate.js", "sweep.js", "rls.sql", "drizzle/meta/_journal.json"]) {
      expect(existsSync(join(outDir, file)), file).toBe(true);
    }
  });

  it("a failed migrate exits 1 without printing the password", () => {
    const wrong = "wrong-password-canary";
    const result = runMigrate(wrong);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).not.toContain(wrong);
    expect(result.stdout + result.stderr).not.toContain(APP_PASSWORD);
  });

  it("the bundled migrate provisions a fresh database", async () => {
    const result = runMigrate(container.getPassword());
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Database ready.");

    const app = postgres({
      host: container.getHost(),
      port: container.getPort(),
      database: container.getDatabase(),
      username: "skillcheck_app",
      password: APP_PASSWORD,
    });
    try {
      const [row] = await app`select relforcerowsecurity from pg_class where relname = 'memberships'`;
      expect(row?.relforcerowsecurity).toBe(true);
    } finally {
      await app.end();
    }
  });

  it("the bundled sweep runs once as the app user and logs its report", () => {
    // The native argon2 module sits next to the bundle in the image; here it comes from the package's own.
    symlinkSync(join(apiDir, "node_modules"), join(outDir, "node_modules"));
    const result = spawnSync("node", [join(outDir, "sweep.js")], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        DB_HOST: container.getHost(),
        DB_PORT: String(container.getPort()),
        DB_NAME: container.getDatabase(),
        DB_USER: "skillcheck_app",
        DB_PASSWORD: APP_PASSWORD,
        SESSION_SECRET: "test-secret-test-secret-test-secret-00",
        KEY_SECRET: "test-key-secret-test-key-secret-test-00",
        APP_URL: "http://localhost:5173",
        SMTP_URL: "smtp://localhost:1025",
        MAIL_FROM: "Vettora <no-reply@example.com>",
      },
    });
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout.trim())).toEqual({
      severity: "INFO",
      message: "sweep finished",
      workspaces: 0,
      submitted: 0,
      notified: 0,
      deleted: 0,
      memberInvitationsDeleted: 0,
      projectsPurged: 0,
      eventsPurged: 0,
      companyInvitationsPurged: 0,
      referralInvitesPurged: 0,
      referralsRewarded: 0,
      sessionsPurged: 0,
      emailLinksPurged: 0,
      failed: 0,
    });
  });
});
