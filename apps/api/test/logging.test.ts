import { Writable } from "node:stream";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SmtpMailer } from "../src/email/mailer.js";
import { loggerOptions, redactUrl } from "../src/http/logging.js";
import { testApp } from "./helpers/app.js";
import { rejectingSmtpServer } from "./helpers/smtp.js";

const TOKEN = "tok-3f9a1c7e5b2d4a6f8e0c";
const ANSWER = "my-secret-answer-42";
const PERSONAL = "ada.lovelace@personal.example";

/** Collects the JSON lines the app logs. */
function capture() {
  const lines: string[] = [];
  const destination = new Writable({
    write(chunk, _enc, done) {
      lines.push(...String(chunk).split("\n").filter(Boolean));
      done();
    },
  });
  return { destination, lines, entries: () => lines.map((l) => JSON.parse(l) as Record<string, unknown>) };
}

describe("redactUrl", () => {
  it("redactUrl hides link tokens", () => {
    expect(redactUrl(`/api/take/${TOKEN}`)).toBe("/api/take/:token");
    expect(redactUrl(`/api/take/${TOKEN}/answers`)).toBe("/api/take/:token/answers");
    expect(redactUrl(`/api/take/${TOKEN}?x=1`)).toBe("/api/take/:token?x=1");
    expect(redactUrl(`/a/${TOKEN}`)).toBe("/a/:token");
    expect(redactUrl(`/a/${TOKEN}/`)).toBe("/a/:token/");
    expect(redactUrl(`/verify-email?token=${TOKEN}`)).toBe("/verify-email?token=:token");
    // Company invitation links: /signup?invite=…
    expect(redactUrl(`/signup?invite=${TOKEN}`)).toBe("/signup?invite=:token");
    expect(redactUrl(`/signup?ref=abc&invite=${TOKEN}&x=1`)).toBe("/signup?ref=abc&invite=:token&x=1");
    expect(redactUrl(`/join?next=1&token=${TOKEN}&x=2`)).toBe("/join?next=1&token=:token&x=2");
    expect(redactUrl("/api/projects/abc")).toBe("/api/projects/abc");
    expect(redactUrl("/app/members")).toBe("/app/members");
  });
});

describe("severity", () => {
  it("pino levels map to Cloud Logging severities", () => {
    const level = loggerOptions().formatters!.level!;
    const mapped = Object.fromEntries(
      (["trace", "debug", "info", "warn", "error", "fatal"] as const).map((l) => [l, level(l, 0)]),
    );
    expect(mapped).toEqual({
      trace: { severity: "DEBUG" },
      debug: { severity: "DEBUG" },
      info: { severity: "INFO" },
      warn: { severity: "WARNING" },
      error: { severity: "ERROR" },
      fatal: { severity: "CRITICAL" },
    });
  });
});

describe("mail errors", () => {
  const ADDRESS = "rejected-person@example.test";
  let smtp: Awaited<ReturnType<typeof rejectingSmtpServer>>;
  beforeAll(async () => {
    smtp = await rejectingSmtpServer();
  });
  afterAll(() => smtp.close());

  it("a failed send keeps only the code and the response code", async () => {
    const err = await new SmtpMailer(smtp.url, "Vettora <no-reply@example.test>")
      .send({ to: ADDRESS, subject: "Hi", text: "Hi" })
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(err).toBeInstanceOf(Error);
    expect(err).toMatchObject({ code: "EENVELOPE", responseCode: 550 });
    expect(JSON.stringify({ ...(err as object), message: (err as Error).message, stack: (err as Error).stack })).not.toContain(ADDRESS);
  });

  describe("in the app", () => {
    let t: Awaited<ReturnType<typeof testApp>>;
    const log = capture();
    beforeAll(async () => {
      t = await testApp(
        {},
        { logger: { destination: log.destination }, mailer: new SmtpMailer(smtp.url, "Vettora <no-reply@example.test>") },
      );
    });
    afterAll(() => t.close());

    it("a rejected recipient's address is not logged", async () => {
      log.lines.length = 0;
      // Sign-up catches the failed verification email and logs it.
      const signUp = await t.app.inject({
        method: "POST",
        url: "/api/auth/signup",
        payload: { companyName: "Acme", name: "Ana", email: ADDRESS, password: "a-long-password-1", acceptDpa: true },
      });
      expect(signUp.statusCode).toBe(201);
      // The password reset answers without waiting for the mail, and logs the failed send.
      const reset = await t.app.inject({
        method: "POST",
        url: "/api/auth/password-reset/request",
        payload: { email: ADDRESS },
      });
      expect(reset.statusCode).toBe(202);
      const errors = () => log.entries().filter((e) => e.severity === "ERROR").map((e) => e.message);
      await vi.waitFor(() => expect(errors()).toEqual(["failed to send verification email", "failed to send reset email"]));
      expect(log.lines.join("\n")).not.toContain(ADDRESS);
    });
  });
});

describe("structured logs", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  const log = capture();
  beforeAll(async () => {
    t = await testApp({}, { logger: { destination: log.destination } });
    // Shaped like PUT /api/take/:token/answers, but failing with an unexpected error.
    t.app.put("/api/take/:token/answers-test", async () => {
      throw new Error("boom in a take route");
    });
    t.app.post("/api/echo-test", async () => ({ ok: true }));
    // A failed query whose bound value is personal data.
    t.app.get("/api/query-fail-test", async () => t.db.execute(sql`select ${PERSONAL}::int`));
  });
  afterAll(() => t.close());

  it("log lines use severity and message", async () => {
    log.lines.length = 0;
    await t.app.inject({ method: "GET", url: "/api/health" });
    const entries = log.entries();
    const incoming = entries.find((e) => e.message === "incoming request");
    expect(incoming).toMatchObject({ severity: "INFO", req: { method: "GET", url: "/api/health" } });
    for (const e of entries) {
      expect(e).not.toHaveProperty("level");
      expect(e).not.toHaveProperty("msg");
    }
  });

  it("an error on a take route logs no token and no answers", async () => {
    log.lines.length = 0;
    const res = await t.app.inject({
      method: "PUT",
      url: `/api/take/${TOKEN}/answers-test?token=${TOKEN}`,
      payload: { answers: [{ questionId: "q1", value: ANSWER }] },
    });
    expect(res.statusCode).toBe(500);
    const text = log.lines.join("\n");
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(ANSWER);
    const error = log.entries().find((e) => e.severity === "ERROR");
    expect(error).toMatchObject({
      "@type": "type.googleapis.com/google.devtools.clouderrorreporting.v1beta1.ReportedErrorEvent",
      url: "/api/take/:token/answers-test?token=:token",
    });
    expect(error!.stack_trace).toMatch(/^Error: boom in a take route\n\s+at /);
  });

  it("a failed query logs its text and database error code, never the bound values", async () => {
    log.lines.length = 0;
    const res = await t.app.inject({ method: "GET", url: "/api/query-fail-test" });
    expect(res.statusCode).toBe(500);
    expect(log.lines.join("\n")).not.toContain(PERSONAL);
    const error = log.entries().find((e) => e.severity === "ERROR");
    expect(error!.stack_trace).toMatch(/^Error: Failed query: select \$1::int \(parameters omitted; database error 22P02\)\n\s+at /);
  });

  it("request bodies are never logged", async () => {
    log.lines.length = 0;
    await t.app.inject({
      method: "POST",
      url: "/api/echo-test",
      headers: { cookie: "sid=cookie-value-x", authorization: "Bearer auth-value-x" },
      payload: { email: "someone@example.test", password: "pw-value-x" },
    });
    const text = log.lines.join("\n");
    expect(log.lines.length).toBeGreaterThan(0);
    for (const secret of ["someone@example.test", "pw-value-x", "cookie-value-x", "auth-value-x"]) {
      expect(text).not.toContain(secret);
    }
    const incoming = log.entries().find((e) => e.message === "incoming request");
    expect(Object.keys(incoming!.req as object).sort()).toEqual(["method", "url"]);
  });
});
