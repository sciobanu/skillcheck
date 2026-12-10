import { Writable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testApp } from "./helpers/app.js";

vi.mock("../src/usage/milestones.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/usage/milestones.js")>()),
  recordActivity: vi.fn(async () => {
    throw Object.assign(new Error("db down for activity@example.test"), { code: "57P01" });
  }),
}));

const EMAIL = "activity@example.test";

describe("activity recording", () => {
  let t: Awaited<ReturnType<typeof testApp>>;
  const lines: string[] = [];
  beforeAll(async () => {
    const destination = new Writable({
      write(chunk, _enc, done) {
        lines.push(...String(chunk).split("\n").filter(Boolean));
        done();
      },
    });
    t = await testApp({}, { logger: { destination } });
  });
  afterAll(() => t.close());

  it("a failure to record activity does not fail the member's request", async () => {
    const signUp = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme", name: "Ana", email: EMAIL, password: "correct horse battery", acceptDpa: true },
    });
    expect(signUp.statusCode).toBe(201);
    const c = signUp.cookies.find((x) => x.name === "sc_session")!;
    lines.length = 0;

    const res = await t.app.inject({ method: "GET", url: "/api/usage", headers: { cookie: `sc_session=${c.value}` } });

    expect(res.statusCode).toBe(200);
    const errors = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.severity === "ERROR");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ message: "activity not recorded", code: "57P01" });
    expect(lines.join("\n")).not.toContain(EMAIL);
  });
});
