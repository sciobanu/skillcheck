import { describe, expect, it } from "vitest";
import { buildDatabaseUrl, parseConfig } from "../src/config.js";

const env = {
  DATABASE_URL: "postgres://skillcheck_app:pw@localhost:5432/skillcheck",
  SESSION_SECRET: "x".repeat(32),
  KEY_SECRET: "k".repeat(32),
  APP_URL: "http://localhost:5173",
  SMTP_URL: "smtp://localhost:1025",
  MAIL_FROM: "Vettora <no-reply@example.com>",
};

describe("parseConfig", () => {
  it("applies defaults", () => {
    const c = parseConfig(env);
    expect(c.port).toBe(3000);
    expect(c.authRateLimitPerMin).toBe(10);
    expect(c.apiRateLimitPerMin).toBe(600);
    expect(c.lookupRateLimitPerMin).toBe(30);
  });

  it("rejects a short session secret", () => {
    expect(() => parseConfig({ ...env, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
  });

  it("needs a key secret of its own", () => {
    const { KEY_SECRET: _, ...without } = env;
    expect(() => parseConfig(without)).toThrow(/KEY_SECRET/);
    expect(() => parseConfig({ ...env, KEY_SECRET: "short" })).toThrow(/KEY_SECRET/);
    expect(() => parseConfig({ ...env, KEY_SECRET: env.SESSION_SECRET })).toThrow(/KEY_SECRET: must differ/);
    expect(() => parseConfig({ ...env, KEY_SECRET: "change-me-to-another-32-or-more-random-characters" })).toThrow(/KEY_SECRET/);
    expect(parseConfig(env).keySecret).toBe("k".repeat(32));
  });

  it("rejects the placeholder from .env.example", () => {
    expect(() =>
      parseConfig({ ...env, SESSION_SECRET: "change-me-to-32-or-more-random-characters" }),
    ).toThrow(/SESSION_SECRET/);
  });

  it("does not require the superuser URL", () => {
    expect(parseConfig(env)).not.toHaveProperty("databaseAdminUrl");
  });

  it("rejects a missing variable", () => {
    const { SMTP_URL: _omit, ...rest } = env;
    expect(() => parseConfig(rest)).toThrow(/SMTP_URL/);
  });

  describe("database settings", () => {
    const base = env;
    it("builds DATABASE_URL from DB_* parts, encoding the password", () => {
      const c = parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: "db.example", DB_NAME: "skillcheck", DB_USER: "skillcheck_app", DB_PASSWORD: "p@ss/w:rd" });
      expect(c.databaseUrl).toBe("postgres://skillcheck_app:p%40ss%2Fw%3Ard@db.example:5432/skillcheck");
    });
    it("builds a socket URL when DB_HOST is a folder", () => {
      const c = parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: "/cloudsql/proj:europe-west1:skillcheck", DB_NAME: "skillcheck", DB_USER: "skillcheck_app", DB_PASSWORD: "pw" });
      expect(c.databaseUrl).toBe("postgres://skillcheck_app:pw@/skillcheck?host=%2Fcloudsql%2Fproj%3Aeurope-west1%3Askillcheck");
    });
    it("lets DATABASE_URL win over DB_* parts", () => {
      const c = parseConfig({ ...base, DB_HOST: "other", DB_NAME: "n", DB_USER: "u", DB_PASSWORD: "p" });
      expect(c.databaseUrl).toBe(env.DATABASE_URL);
    });
    it("names the missing DB_* keys", () =>
      expect(() => parseConfig({ ...base, DATABASE_URL: undefined, DB_HOST: "h" })).toThrow(/DB_NAME.*DB_USER.*DB_PASSWORD/));
    it("exports buildDatabaseUrl with a custom port", () => {
      expect(buildDatabaseUrl({ host: "h", port: 6543, name: "n", user: "u", password: "p" })).toBe("postgres://u:p@h:6543/n");
    });
  });

  describe("TRUST_PROXY", () => {
    it("defaults to 0", () => expect(parseConfig(env).trustProxy).toBe(0));
    it("accepts a hop count", () => expect(parseConfig({ ...env, TRUST_PROXY: "1" }).trustProxy).toBe(1));
    it("rejects values that are not a whole number", () => {
      expect(() => parseConfig({ ...env, TRUST_PROXY: "true" })).toThrow(/TRUST_PROXY/);
      expect(() => parseConfig({ ...env, TRUST_PROXY: "-1" })).toThrow(/TRUST_PROXY/);
    });
  });

  describe("PLATFORM_ADMIN_EMAILS", () => {
    it("defaults to none", () => expect(parseConfig(env).platformAdminEmails).toEqual([]));
    it("is split, trimmed and lower-cased", () =>
      expect(
        parseConfig({ ...env, PLATFORM_ADMIN_EMAILS: " Ops@Example.test, ,second@example.test " }).platformAdminEmails,
      ).toEqual(["ops@example.test", "second@example.test"]));
  });

  describe("Microsoft Graph email", () => {
    const graph = { MS_TENANT_ID: "tenant-0000", MS_CLIENT_ID: "client-0000", MS_CLIENT_SECRET: "secret-0000" };
    it("uses SMTP without the MS_* variables", () => {
      const c = parseConfig(env);
      expect(c.smtpUrl).toBe("smtp://localhost:1025");
      expect(c.graph).toBeUndefined();
    });
    it("uses Graph when all three are set, without SMTP_URL", () => {
      const { SMTP_URL: _omit, ...rest } = env;
      const c = parseConfig({ ...rest, ...graph });
      expect(c.graph).toEqual({ tenantId: "tenant-0000", clientId: "client-0000", clientSecret: "secret-0000" });
      expect(c.smtpUrl).toBeUndefined();
    });
    it("prefers Graph when SMTP_URL is also set", () => {
      const c = parseConfig({ ...env, ...graph });
      expect(c.graph).toBeDefined();
      expect(c.smtpUrl).toBeUndefined();
    });
    it("names the missing MS_* variable of a partial set", () => {
      expect(() => parseConfig({ ...env, MS_TENANT_ID: "t", MS_CLIENT_ID: "c" })).toThrow(/missing: MS_CLIENT_SECRET\)/);
      expect(() => parseConfig({ ...env, MS_CLIENT_SECRET: "s" })).toThrow(/missing: MS_TENANT_ID, MS_CLIENT_ID\)/);
    });
    it("needs a sender address in MAIL_FROM", () => {
      expect(() => parseConfig({ ...env, ...graph, MAIL_FROM: "Vettora" })).toThrow(/MAIL_FROM: must be an email address/);
      expect(parseConfig({ ...env, ...graph, MAIL_FROM: "hello@example.test" }).mailFrom).toBe("hello@example.test");
      expect(parseConfig({ ...env, MAIL_FROM: "Vettora" }).mailFrom).toBe("Vettora");
    });
    it("treats empty MS_* values as unset", () => {
      expect(parseConfig({ ...env, MS_TENANT_ID: "", MS_CLIENT_ID: "", MS_CLIENT_SECRET: "" }).graph).toBeUndefined();
      expect(() => parseConfig({ ...env, ...graph, MS_CLIENT_SECRET: "" })).toThrow(/missing: MS_CLIENT_SECRET/);
    });
    it("never puts the secret in the error", () => {
      expect(() => parseConfig({ ...env, MS_TENANT_ID: "t", MS_CLIENT_SECRET: "secret-0000" })).toThrow(
        expect.objectContaining({ message: expect.not.stringContaining("secret-0000") }),
      );
    });
  });

  it("passes WEB_DIST through", () => expect(parseConfig({ ...env, WEB_DIST: "/srv/web" }).webDist).toBe("/srv/web"));
});
