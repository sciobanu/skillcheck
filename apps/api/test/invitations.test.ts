import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signLink } from "../src/candidates/links.js";
import { invitations, projects, usage, users, workspaces } from "../src/db/schema.js";
import { monthOf } from "../src/usage/service.js";
import { testApp } from "./helpers/app.js";

type T = Awaited<ReturnType<typeof testApp>>;

const PASSWORD = "correct horse battery";
const DAY = 24 * 3600 * 1000;
const FILE = {
  title: "Screening",
  totalTimeMinutes: 10,
  sections: [
    {
      id: "A",
      title: "Basics",
      questions: [{ id: "A1", title: "Pick one", type: "RADIO", options: ["x", "y"], correctAnswers: ["x"], points: 1 }],
    },
  ],
};
const BAD_LINK = {
  error: "This link isn't valid. Check that you copied all of it, or ask the hiring team for a new one.",
};

describe("invitations", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp();
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });

  let n = 0;
  /** A signed-in admin (email verified unless told otherwise), a candidate and a project with a file. */
  async function setup(verified = true) {
    const email = `inv${++n}@example.com`;
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Acme Hiring",
      name: "Ana",
      email,
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(201);
    const c = res.cookies.find((x) => x.name === "sc_session");
    const cookie = `sc_session=${c!.value}`;
    const { workspaceId, userId } = res.json() as { workspaceId: string; userId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, userId));
    const candidate = (
      await call("POST", "/api/candidates", cookie, { name: "Bea Lane", email: `bea${n}@example.test` })
    ).json() as { id: string };
    const projectId = await mkProject(workspaceId, "Backend screening");
    if (!verified) await t.adminDb.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, userId));
    return { cookie, workspaceId, userId, candidateId: candidate.id, projectId };
  }
  async function mkProject(workspaceId: string, name: string, extra: Partial<typeof projects.$inferInsert> = {}) {
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name, assessment: FILE, fileName: "q.json", status: "active", ...extra })
      .returning();
    return p!.id;
  }
  const invite = (cookie: string, candidateId: string, projectId: string) =>
    call("POST", `/api/candidates/${candidateId}/invitations`, cookie, { projectId });
  const tokenOf = (text: string) => /\/a\/([A-Za-z0-9_-]{86,91})/.exec(text)![1]!;
  const take = (token: string) => call("GET", `/api/take/${token}`);

  it("inviting emails the candidate a working link", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const res = await invite(cookie, candidateId, projectId);
    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: expect.any(String),
      projectId,
      projectName: "Backend screening",
      state: "invited",
      sentAt: t.clock.now,
      expiresAt: t.clock.now + 14 * DAY,
      opensAt: null,
      coordinator: null,
      attempts: 0,
      retakesLeft: 1,
      score: null,
      submittedAt: null,
      decision: null,
    });
    expect(t.mailer.sent).toHaveLength(1);
    const mail = t.mailer.sent[0]!;
    expect(mail.to).toMatch(/^bea\d+@example\.test$/);
    expect(mail.subject).toBe("Acme Hiring invited you to an assessment");
    expect(mail.text).toContain(
      "Hello Bea Lane, Acme Hiring invited you to take the Backend screening assessment on Vettora.",
    );
    expect(mail.text).toContain("Open the assessment: http://localhost:5173/a/");
    expect(mail.text).toMatch(/It works until \d{1,2} \w+ \d{4} \(UTC\)\./);

    const page = await take(tokenOf(mail.text));
    expect(page.statusCode).toBe(200);
    expect(page.json()).toMatchObject({
      workspaceName: "Acme Hiring",
      projectName: "Backend screening",
      candidateName: "Bea Lane",
      state: "available",
      timeFactor: 1,
      intro: { title: "Screening", totalTimeMinutes: 10 },
    });
    const list = (await call("GET", "/api/candidates", cookie)).json();
    expect(list[0].invitations[0].state).toBe("invited");
  });

  it("copy link returns the same link without an email; nothing works until the email is confirmed", async () => {
    const a = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(a.cookie, a.candidateId, a.projectId)).json();
    const res = await call("GET", `/api/invitations/${view.id}/link`, a.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json().url).toBe(`http://localhost:5173/a/${tokenOf(t.mailer.sent[0]!.text)}`);
    expect(t.mailer.sent).toHaveLength(1);

    await t.adminDb.update(users).set({ emailVerifiedAt: null }).where(eq(users.id, a.userId));
    expect((await call("GET", `/api/invitations/${view.id}/link`, a.cookie)).statusCode).toBe(403);
    const resend = await call("POST", `/api/invitations/${view.id}/resend`, a.cookie);
    expect(resend.statusCode).toBe(403);
    expect(t.mailer.sent).toHaveLength(1);
  });

  it("resend sends a new link, the old one stops working, and the expiry restarts", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(cookie, candidateId, projectId)).json();
    t.clock.now += 10 * DAY;
    const res = await call("POST", `/api/invitations/${view.id}/resend`, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: view.id,
      state: "invited",
      sentAt: t.clock.now,
      expiresAt: t.clock.now + 14 * DAY,
    });
    expect(t.mailer.sent).toHaveLength(2);
    const [oldToken, newToken] = [tokenOf(t.mailer.sent[0]!.text), tokenOf(t.mailer.sent[1]!.text)];
    expect(newToken).not.toBe(oldToken);
    expect((await take(oldToken)).statusCode).toBe(404);
    // Copy link gives the current one.
    expect((await call("GET", `/api/invitations/${view.id}/link`, cookie)).json().url).toBe(`http://localhost:5173/a/${newToken}`);
    t.clock.now += 10 * DAY;
    expect((await take(newToken)).json().state).toBe("available");
  });

  it("resend while the candidate is taking the assessment keeps their link", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(cookie, candidateId, projectId)).json();
    const token = tokenOf(t.mailer.sent[0]!.text);
    const started = await call("POST", `/api/take/${token}/begin`, undefined, { fields: [], consent: true });
    expect(started.statusCode).toBe(201);
    expect((await call("POST", `/api/invitations/${view.id}/resend`, cookie)).statusCode).toBe(200);
    expect(tokenOf(t.mailer.sent[1]!.text)).toBe(token);
    expect((await take(token)).json().state).toBe("in_progress");
  });

  it("changing the candidate's email retires the link sent to the old address", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(cookie, candidateId, projectId)).json();
    const oldToken = tokenOf(t.mailer.sent[0]!.text);
    const patched = await call("PATCH", `/api/candidates/${candidateId}`, cookie, { email: "moved@example.test" });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().invitations[0]).toMatchObject({ id: view.id, sentAt: null });
    expect((await take(oldToken)).statusCode).toBe(404);
    const url = (await call("GET", `/api/invitations/${view.id}/link`, cookie)).json().url as string;
    expect(url).not.toContain(oldToken);
    // The same address again changes nothing.
    const same = await call("PATCH", `/api/candidates/${candidateId}`, cookie, { email: "Moved@example.test" });
    expect(same.statusCode).toBe(200);
    expect((await call("GET", `/api/invitations/${view.id}/link`, cookie)).json().url).toBe(url);
  });

  it("changing the email of a candidate in the middle of the assessment keeps their link", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    await invite(cookie, candidateId, projectId);
    const token = tokenOf(t.mailer.sent[0]!.text);
    expect((await call("POST", `/api/take/${token}/begin`, undefined, { fields: [], consent: true })).statusCode).toBe(201);
    expect((await call("PATCH", `/api/candidates/${candidateId}`, cookie, { email: "moved2@example.test" })).statusCode).toBe(200);
    expect((await take(token)).json().state).toBe("in_progress");
  });

  it("a company in its first week sends at most 25 invitation emails a day", async () => {
    const { cookie, workspaceId, candidateId, projectId } = await setup();
    await t.adminDb.update(workspaces).set({ createdAt: new Date(t.clock.now - DAY) }).where(eq(workspaces.id, workspaceId));
    const others = await Promise.all(Array.from({ length: 25 }, (_, i) => mkProject(workspaceId, `Filler ${i}`)));
    await t.adminDb.insert(invitations).values(
      others.map((p) => ({ workspaceId, candidateId, projectId: p, expiresAt: new Date(t.clock.now + DAY), sentAt: new Date(t.clock.now) })),
    );
    const res = await invite(cookie, candidateId, projectId);
    expect(res.statusCode).toBe(429);
    expect(res.json()).toEqual({ error: "A new organization can send 25 invitation emails a day in its first week. Try again tomorrow." });
    // An older company has only the monthly allowance.
    await t.adminDb.update(workspaces).set({ createdAt: new Date(t.clock.now - 8 * DAY) }).where(eq(workspaces.id, workspaceId));
    expect((await invite(cookie, candidateId, projectId)).statusCode).toBe(201);
  });

  it("links are signed with the key secret; a link signed with the session secret before it existed still works", async () => {
    const { cookie, workspaceId, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(cookie, candidateId, projectId)).json();
    const token = tokenOf(t.mailer.sent[0]!.text);
    expect(token).toBe(signLink(t.app.config.keySecret, workspaceId, view.id));
    // The same invitation's link as mailed before the key secret existed.
    expect((await take(signLink(t.app.config.sessionSecret, workspaceId, view.id))).statusCode).toBe(200);
    expect((await take(signLink("some-other-secret-some-other-secret-0", workspaceId, view.id))).statusCode).toBe(404);
  });

  it("invitation emails link the workspace logo", async () => {
    const a = await setup();
    t.mailer.sent.length = 0;
    const first = (await invite(a.cookie, a.candidateId, a.projectId)).json();
    expect(t.mailer.sent[0]!.html).not.toContain("<img");

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const up = await call("PUT", "/api/settings/logo", a.cookie, {
      dataUrl: `data:image/png;base64,${png.toString("base64")}`,
      width: 120,
      height: 40,
    });
    expect(up.statusCode).toBe(200);
    const logo = `http://localhost:5173${up.json().logoUrl}`;
    expect((await call("POST", `/api/invitations/${first.id}/resend`, a.cookie)).statusCode).toBe(200);
    expect(t.mailer.sent[1]!.html).toMatch(new RegExp(`^<img src="${logo}" alt="Acme Hiring" height="40">`));
    const projectId = await mkProject(a.workspaceId, "Second project");
    await invite(a.cookie, a.candidateId, projectId);
    expect(t.mailer.sent[2]!.html).toContain(`<img src="${logo}"`);
    expect(t.mailer.sent[2]!.text).not.toContain("logos");
  });

  it("expired links say so", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    await invite(cookie, candidateId, projectId);
    t.clock.now += 14 * DAY + 1;
    expect((await take(tokenOf(t.mailer.sent[0]!.text))).json().state).toBe("expired");
    const list = (await call("GET", "/api/candidates", cookie)).json();
    expect(list[0].invitations[0].state).toBe("expired");
  });

  it("a cancelled invitation's link stops working", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(cookie, candidateId, projectId)).json();
    expect((await call("DELETE", `/api/invitations/${view.id}`, cookie)).statusCode).toBe(204);
    const res = await take(tokenOf(t.mailer.sent[0]!.text));
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(BAD_LINK);
    expect((await call("DELETE", `/api/invitations/${view.id}`, cookie)).statusCode).toBe(404);
  });

  it("an invalid token is a 404", async () => {
    const res = await take("nonsense");
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual(BAD_LINK);
  });

  it("archived projects and draft projects take no invitations", async () => {
    const { cookie, workspaceId, candidateId } = await setup();
    const archived = await mkProject(workspaceId, "Old", { status: "archived" });
    const res = await invite(cookie, candidateId, archived);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This project is archived. Reactivate it to invite candidates." });
    const empty = await mkProject(workspaceId, "Empty", { assessment: null, fileName: null, status: "draft" });
    const res2 = await invite(cookie, candidateId, empty);
    expect(res2.statusCode).toBe(409);
    expect(res2.json()).toEqual({ error: "Activate the project to invite candidates." });
    expect((await invite(cookie, candidateId, "not-a-uuid")).json()).toEqual({ error: "Project not found." });
    expect((await invite(cookie, "not-a-uuid", empty)).json()).toEqual({ error: "Candidate not found." });
  });

  it("a closed project's link says closed", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    await invite(cookie, candidateId, projectId);
    await t.adminDb.update(projects).set({ status: "archived" }).where(eq(projects.id, projectId));
    expect((await take(tokenOf(t.mailer.sent[0]!.text))).json().state).toBe("closed");
  });

  it("the link page says unavailable when the cap is reached", async () => {
    const { cookie, workspaceId, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    await invite(cookie, candidateId, projectId);
    await t.adminDb
      .insert(usage)
      .values({ workspaceId, month: monthOf(t.clock.now), started: 25 })
      .onConflictDoUpdate({ target: [usage.workspaceId, usage.month], set: { started: 25 } });
    expect((await take(tokenOf(t.mailer.sent[0]!.text))).json().state).toBe("unavailable");
  });

  it("inviting twice to the same project is refused", async () => {
    const { cookie, candidateId, projectId } = await setup();
    expect((await invite(cookie, candidateId, projectId)).statusCode).toBe(201);
    t.mailer.sent.length = 0;
    const res = await invite(cookie, candidateId, projectId);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This candidate is already invited to this project." });
    expect(t.mailer.sent).toHaveLength(0);
  });

  it("an admin with an unconfirmed email can't invite", async () => {
    const { cookie, workspaceId, candidateId, projectId } = await setup(false);
    t.mailer.sent.length = 0;
    const res = await invite(cookie, candidateId, projectId);
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one." });
    expect(t.mailer.sent).toHaveLength(0);
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.workspaceId, workspaceId))).toHaveLength(0);
  });

  it("a failed email keeps the invitation as not sent", async () => {
    const { cookie, candidateId, projectId } = await setup();
    t.mailer.sent.length = 0;
    const original = t.mailer.send;
    t.mailer.send = () => Promise.reject(new Error("smtp down"));
    let view;
    try {
      const res = await invite(cookie, candidateId, projectId);
      expect(res.statusCode).toBe(201);
      view = res.json();
      expect(view).toMatchObject({ state: "not_sent", sentAt: null });
    } finally {
      t.mailer.send = original;
    }
    expect(t.mailer.sent).toHaveLength(0);
    const list = (await call("GET", "/api/candidates", cookie)).json();
    expect(list[0].invitations[0].state).toBe("not_sent");

    const res = await call("POST", `/api/invitations/${view.id}/resend`, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ state: "invited", sentAt: t.clock.now });
    expect(t.mailer.sent).toHaveLength(1);
  });

  it("another workspace's invitation is invisible and untouchable", async () => {
    const a = await setup();
    const b = await setup();
    t.mailer.sent.length = 0;
    const view = (await invite(a.cookie, a.candidateId, a.projectId)).json();
    const tokenA = tokenOf(t.mailer.sent[0]!.text);
    for (const [method, url] of [
      ["POST", `/api/invitations/${view.id}/resend`],
      ["GET", `/api/invitations/${view.id}/link`],
      ["DELETE", `/api/invitations/${view.id}`],
    ] as const) {
      const res = await call(method, url, b.cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Invitation not found." });
    }
    expect((await invite(b.cookie, a.candidateId, b.projectId)).json()).toEqual({ error: "Candidate not found." });
    expect((await invite(b.cookie, b.candidateId, a.projectId)).json()).toEqual({ error: "Project not found." });
    expect(await t.adminDb.select().from(invitations).where(eq(invitations.id, view.id))).toHaveLength(1);

    // A token signed for workspace B with A's invitation id finds nothing.
    const forged = signLink(t.app.config.keySecret, b.workspaceId, view.id);
    expect((await take(forged)).statusCode).toBe(404);
    expect((await take(tokenA)).statusCode).toBe(200);
  });
});
