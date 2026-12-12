import { assessmentSummary, validateAssessment } from "@skillcheck/engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { candidateInvite } from "../src/email/templates.js";
import { TEMPLATES } from "../src/projects/templates.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const PASSWORD = "correct horse battery";
const BRANDS = ["Google", "Amazon", "Microsoft", "Zendesk", "Salesforce", "Freshdesk", "Intercom", "Slack", "Apple", "Oracle"];
const BLUEPRINT = { "customer-support": 20, "backend-developer": 25 } as const;

describe("templates", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PUT", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  async function signup(email: string) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName: "Acme", name: "Ana", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    return cookieOf(res);
  }

  it("both templates are valid and match their blueprint", () => {
    expect(TEMPLATES.map((x) => x.id)).toEqual(["customer-support", "backend-developer"]);
    for (const { id, file } of TEMPLATES) {
      const result = validateAssessment(file);
      expect(result.ok ? [] : result.errors, id).toEqual([]);
      expect(assessmentSummary(file), id).toMatchObject({
        sectionCount: 3,
        questionCount: 18,
        fileQuestionCount: 22,
        pooled: true,
        totalTimeMinutes: BLUEPRINT[id],
      });
      expect(file.description?.trim(), id).toBeTruthy();
      // The server records when an attempt starts, so the candidate is not asked for the date.
      expect(file.candidateFields?.map((f) => f.title), id).toEqual(["Candidate name"]);
      const questions = file.sections.flatMap((s) => s.questions);
      expect(questions.filter((q) => q.type === "CHECKBOX").length, id).toBeGreaterThanOrEqual(3);
      expect(questions.every((q) => q.answerExplanation?.trim()), id).toBe(true);
      const text = questions.flatMap((q) => [q.title, ...q.options]).join("\n");
      for (const brand of BRANDS) expect(text, `${id} mentions ${brand}`).not.toMatch(new RegExp(`\\b${brand}\\b`, "i"));
    }
  });

  it("lists the templates", async () => {
    const cookie = await signup("t1@example.com");
    const res = await call("GET", "/api/templates", cookie);
    expect(res.statusCode).toBe(200);
    const list = res.json();
    expect(list).toHaveLength(2);
    expect(list[0]).toEqual({
      id: "customer-support",
      description: TEMPLATES[0]!.file.description,
      ...assessmentSummary(TEMPLATES[0]!.file),
    });
    expect(list[0].title).toBe("Customer Support Associate – Screening");
    expect(list[1]).toMatchObject({ id: "backend-developer", title: "Backend Developer – Screening", questionCount: 18 });

    expect((await call("GET", "/api/templates")).statusCode).toBe(401);
  });

  it("creates a project from a template", async () => {
    const cookie = await signup("t2@example.com");
    const original = structuredClone(TEMPLATES[0]!.file);
    const res = await call("POST", "/api/projects/from-template", cookie, { templateId: "customer-support" });
    expect(res.statusCode).toBe(201);
    const p = res.json();
    expect(p).toMatchObject({
      name: "Customer Support Associate – Screening",
      description: "",
      welcome: "",
      status: "ready",
      fileName: "customer-support.json",
      uploadedAt: t.clock.now,
      uploadedBy: "Ana",
      assessment: original,
    });
    expect((await call("GET", `/api/projects/${p.id}`, cookie)).json().assessment).toEqual(original);

    const q = original.sections[0]!.questions[0]!;
    const edit = await call("PUT", `/api/projects/${p.id}/questions/${q.id}`, cookie, {
      title: "Edited title",
      type: q.type,
      options: q.options,
      correctAnswers: q.correctAnswers,
      points: q.points,
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().assessment.sections[0].questions[0].title).toBe("Edited title");
    expect(TEMPLATES[0]!.file).toEqual(original);
  });

  it("unknown template id → 404", async () => {
    const cookie = await signup("t3@example.com");
    const res = await call("POST", "/api/projects/from-template", cookie, { templateId: "nope" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Template not found." });
    expect((await call("GET", "/api/projects", cookie)).json()).toEqual([]);
  });
});

describe("email templates", () => {
  it("the invitation email shows the logo when there is one", () => {
    const expires = Date.UTC(2026, 11, 24);
    const logo = "https://app.example.test/api/logos/w1/0123456789abcdef";
    const plain = candidateInvite("Acme & Co", "Bea", "Support", "https://app.example.test/a/x", expires, null);
    const branded = candidateInvite("Acme & Co", "Bea", "Support", "https://app.example.test/a/x", expires, logo);
    expect(plain.html).not.toContain("<img");
    expect(branded.html.startsWith(`<img src="${logo}" alt="Acme &amp; Co" height="40">`)).toBe(true);
    expect(branded.html).toContain(plain.html);
    expect(branded.text).toBe(plain.text);
    expect(branded.subject).toBe(plain.subject);
  });
});
