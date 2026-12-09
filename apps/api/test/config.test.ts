import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";

const env = {
  DATABASE_URL: "postgres://skillcheck_app:pw@localhost:5432/skillcheck",
  SESSION_SECRET: "x".repeat(32),
  APP_URL: "http://localhost:5173",
  SMTP_URL: "smtp://localhost:1025",
  MAIL_FROM: "SkillCheck <no-reply@example.com>",
};

describe("parseConfig", () => {
  it("applies defaults", () => {
    const c = parseConfig(env);
    expect(c.port).toBe(3000);
    expect(c.authRateLimitPerMin).toBe(10);
  });

  it("rejects a short session secret", () => {
    expect(() => parseConfig({ ...env, SESSION_SECRET: "short" })).toThrow(/SESSION_SECRET/);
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
});
