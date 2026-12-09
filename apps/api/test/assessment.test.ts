import { readFileSync } from "node:fs";
import { validateAssessment, type AssessmentFile } from "@skillcheck/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const fixture = (path: string) =>
  JSON.parse(readFileSync(new URL(`../../../packages/engine/test/fixtures/${path}`, import.meta.url), "utf8"));
const support = fixture("valid/support.json") as AssessmentFile;
const example = fixture("valid/example.json") as AssessmentFile;
const radioTwo = fixture("invalid/radio-two-answers.json");
const PASSWORD = "correct horse battery";

describe("assessment upload and question edit", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PUT", url: string, cookie: string, payload?: object | string) =>
    t.app.inject({
      method,
      url,
      payload,
      headers: typeof payload === "string" ? { cookie, "content-type": "application/json" } : { cookie },
    });

  async function signup(email: string, companyName = "Acme") {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName, name: "Ana", email, password: PASSWORD },
    });
    expect(res.statusCode).toBe(201);
    return cookieOf(res);
  }
  async function project(cookie: string) {
    return (await call("POST", "/api/projects", cookie, { name: "P" })).json().id as string;
  }
  const upload = (cookie: string, id: string, assessment: unknown, fileName = "file.json") =>
    call("PUT", `/api/projects/${id}/assessment`, cookie, { fileName, assessment });
  const edit = (cookie: string, id: string, qid: string, body: object) =>
    call("PUT", `/api/projects/${id}/questions/${qid}`, cookie, body);
  const stored = async (cookie: string, id: string) =>
    (await call("GET", `/api/projects/${id}`, cookie)).json().assessment;
  const questionEdit = (q: AssessmentFile["sections"][number]["questions"][number], extra: object = {}) => ({
    title: q.title,
    type: q.type,
    options: q.options,
    correctAnswers: q.correctAnswers,
    points: q.points,
    ...extra,
  });
  const a1 = support.sections[0]!.questions[0]!;

  it("uploads a valid file", async () => {
    const cookie = await signup("a1@example.com");
    const id = await project(cookie);
    const res = await upload(cookie, id, support, "support.json");
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.assessment).toEqual(support);
    expect(body.fileName).toBe("support.json");
    expect(body.uploadedAt).toBe(t.clock.now);
    const list = (await call("GET", "/api/projects", cookie)).json();
    expect(list[0].assessment.title).toBe(support.title);
  });

  it("rejects an invalid file with the engine's messages", async () => {
    const cookie = await signup("a2@example.com");
    const id = await project(cookie);
    const res = await upload(cookie, id, radioTwo);
    const check = validateAssessment(radioTwo);
    expect(check.ok).toBe(false);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toEqual({ error: "This file can't be used.", errors: check.ok ? [] : check.errors });
    expect((await call("GET", `/api/projects/${id}`, cookie)).json().assessment).toBeNull();
  });

  it("re-upload replaces the file", async () => {
    const cookie = await signup("a3@example.com");
    const id = await project(cookie);
    await upload(cookie, id, support, "one.json");
    t.clock.now += 1000;
    const res = await upload(cookie, id, example, "two.json");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ fileName: "two.json", uploadedAt: t.clock.now, assessment: example });
  });

  it("upload limits and malformed bodies give clear errors", async () => {
    const cookie = await signup("a4@example.com");
    const id = await project(cookie);
    const big = await upload(cookie, id, { pad: "x".repeat(1_048_577) });
    expect(big.statusCode).toBe(413);
    expect(big.json()).toEqual({ error: "This file is too large. The limit is 1 MB." });

    const arr = await upload(cookie, id, []);
    expect(arr.statusCode).toBe(422);
    expect(arr.json().errors).toContain("The file must contain one JSON object.");

    const bad = await call("PUT", `/api/projects/${id}/assessment`, cookie, "{not json");
    expect(bad.statusCode).toBe(400);
    expect(typeof bad.json().error).toBe("string");
  });

  it("edits a question", async () => {
    const cookie = await signup("a5@example.com");
    const id = await project(cookie);
    await upload(cookie, id, support, "support.json");
    t.clock.now += 1000;
    const res = await edit(cookie, id, "A1", {
      title: "New title",
      type: "RADIO",
      options: ["Same", "Different", "Unsure"],
      correctAnswers: ["Unsure"],
      points: 2,
      answerExplanation: "Because",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const q = body.assessment.sections[0].questions[0];
    expect(q).toMatchObject({
      id: "A1",
      required: true,
      title: "New title",
      options: ["Same", "Different", "Unsure"],
      correctAnswers: ["Unsure"],
      answerExplanation: "Because",
    });
    expect(body.assessment.sections[0].questions.slice(1)).toEqual(support.sections[0]!.questions.slice(1));
    expect(body.assessment.sections.slice(1)).toEqual(support.sections.slice(1));
    expect(body.uploadedAt).toBe(t.clock.now);
    expect(body.fileName).toBe("support.json");
  });

  it("blank code and explanation remove the keys", async () => {
    const cookie = await signup("a6@example.com");
    const id = await project(cookie);
    const withCode = structuredClone(support);
    withCode.sections[0]!.questions[0]!.code = "x = 1";
    await upload(cookie, id, withCode);
    const res = await edit(cookie, id, "A1", questionEdit(a1, { code: "  ", answerExplanation: "" }));
    expect(res.statusCode).toBe(200);
    const q = res.json().assessment.sections[0].questions[0];
    expect(q).not.toHaveProperty("code");
    expect(q).not.toHaveProperty("answerExplanation");
  });

  it("editing points recomputes totalPoints", async () => {
    const cookie = await signup("a7@example.com");
    const id = await project(cookie);
    await upload(cookie, id, support);
    expect(support.totalPoints).toBe(18);
    const res = await edit(cookie, id, "A1", questionEdit(a1, { points: a1.points + 2 }));
    expect(res.statusCode).toBe(200);
    const file = res.json().assessment;
    expect(file.totalPoints).toBe(20);
    expect(validateAssessment(file).ok).toBe(true);
    expect((await stored(cookie, id)).totalPoints).toBe(20);
  });

  it("an invalid question edit is refused and the stored file is unchanged", async () => {
    const cookie = await signup("a8@example.com");
    const id = await project(cookie);
    await upload(cookie, id, support);
    const before = await stored(cookie, id);
    const twoAnswers = await edit(cookie, id, "A1", questionEdit(a1, { correctAnswers: ["Same", "Different"] }));
    const notAnOption = await edit(cookie, id, "A1", questionEdit(a1, { correctAnswers: ["Nope"] }));
    for (const res of [twoAnswers, notAnOption]) {
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toBe("This file can't be used.");
      expect(res.json().errors.length).toBeGreaterThan(0);
    }
    expect(await stored(cookie, id)).toEqual(before);

    const id2 = await project(cookie);
    await upload(cookie, id2, example);
    const before2 = await stored(cookie, id2);
    const pooled = example.sections[0]!;
    expect(pooled.pickQuestions).toBeDefined();
    const q = pooled.questions[0]!;
    const res = await edit(cookie, id2, q.id, questionEdit(q, { points: q.points + 1 }));
    expect(res.statusCode).toBe(422);
    expect(res.json().errors.length).toBeGreaterThan(0);
    expect(await stored(cookie, id2)).toEqual(before2);
  });

  it("question edits need a file and a known question", async () => {
    const cookie = await signup("a9@example.com");
    const id = await project(cookie);
    const none = await edit(cookie, id, "A1", questionEdit(a1));
    expect(none.statusCode).toBe(409);
    expect(none.json()).toEqual({ error: "Upload the assessment first." });
    await upload(cookie, id, support);
    const unknown = await edit(cookie, id, "ZZ", questionEdit(a1));
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Question not found." });
  });

  it("another workspace cannot upload to or edit a project", async () => {
    const a = await signup("a10a@example.com", "Alpha");
    const b = await signup("a10b@example.com", "Bravo");
    const id = await project(a);
    await upload(a, id, support);
    for (const res of [await upload(b, id, example), await edit(b, id, "A1", questionEdit(a1))]) {
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Project not found." });
    }
    expect((await stored(a, id)).title).toBe(support.title);
  });
});
