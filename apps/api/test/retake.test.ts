import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { projects } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD, supportFile, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;

const MIN = 60_000;
const DAY = 24 * 3600 * 1000;

describe("retakes", () => {
  let t: T;
  let base: number;
  beforeAll(async () => {
    t = await testApp();
    base = t.clock.now;
  });
  afterAll(() => t.close());
  beforeEach(() => {
    t.clock.now = base;
  });

  const kit = takeKit(() => t);
  let n = 0;
  /** An admin session with a project holding the support file, and one candidate invited to it. */
  async function setup(linkDays = 14) {
    const res = await t.app.inject({
      method: "POST",
      url: "/api/auth/signup",
      payload: { companyName: "Acme Hiring", name: "Ana", email: `retake${++n}@example.com`, password: PASSWORD, acceptDpa: true },
    });
    const { workspaceId } = res.json() as { workspaceId: string };
    const cookie = `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
    const [p] = await t.adminDb
      .insert(projects)
      .values({ workspaceId, name: "Support", assessment: supportFile, fileName: "q.json", linkDays, status: "active" })
      .returning();
    const inv = await kit.invite(workspaceId, p!.id);
    return { workspaceId, cookie, ...inv };
  }
  const retake = (cookie: string, id: string) =>
    t.app.inject({ method: "POST", url: `/api/invitations/${id}/retake`, headers: { cookie } });
  /** Starts an attempt and lets its time run out, so it is submitted by the clock. */
  async function startAndTimeOut(token: string) {
    expect((await kit.begin(token)).statusCode).toBe(201);
    t.clock.now += 60 * MIN;
    expect((await kit.take(token)).json().state).toBe("submitted");
  }
  const viewOf = async (cookie: string, id: string) => {
    const list = (await t.app.inject({ method: "GET", url: "/api/candidates", headers: { cookie } })).json();
    return list.flatMap((c: { invitations: { id: string }[] }) => c.invitations).find((i: { id: string }) => i.id === id);
  };

  it("allow retake opens the link again and keeps the earlier attempt", async () => {
    const s = await setup(7);
    await startAndTimeOut(s.token);
    const before = await viewOf(s.cookie, s.invitationId);
    expect(before).toMatchObject({ state: "submitted", attempts: 1, retakesLeft: 0 });

    t.clock.now += DAY;
    const res = await retake(s.cookie, s.invitationId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      id: s.invitationId,
      state: "not_sent",
      attempts: 1,
      retakesLeft: 1,
      expiresAt: t.clock.now + 7 * DAY,
      score: before.score,
      submittedAt: before.submittedAt,
    });
    expect((await kit.take(s.token)).json().state).toBe("available");
    expect((await kit.attemptsOf(s.workspaceId)).filter((a) => a.status === "submitted")).toHaveLength(1);
  });

  it("allow retake on a link that already expired makes it available again", async () => {
    const s = await setup(7);
    await startAndTimeOut(s.token);
    t.clock.now += 15 * DAY;
    expect(await viewOf(s.cookie, s.invitationId)).toMatchObject({ state: "submitted" });
    expect((await retake(s.cookie, s.invitationId)).statusCode).toBe(200);
    expect((await kit.take(s.token)).json().state).toBe("available");
    expect((await viewOf(s.cookie, s.invitationId)).expiresAt).toBe(t.clock.now + 7 * DAY);
  });

  it("a retake counts as a new candidate", async () => {
    const s = await setup();
    await startAndTimeOut(s.token);
    expect(await kit.startedOf(s.workspaceId)).toBe(1);
    expect((await retake(s.cookie, s.invitationId)).statusCode).toBe(200);
    expect((await kit.begin(s.token)).statusCode).toBe(201);
    expect(await kit.startedOf(s.workspaceId)).toBe(2);
    expect(await viewOf(s.cookie, s.invitationId)).toMatchObject({ state: "in_progress", attempts: 2, retakesLeft: 0 });
  });

  it("retake is refused while in progress or already allowed", async () => {
    const s = await setup();
    const nothing = { error: "There is nothing to retake yet." };
    expect((await retake(s.cookie, s.invitationId)).json()).toEqual(nothing);
    await kit.begin(s.token);
    const running = await retake(s.cookie, s.invitationId);
    expect(running.statusCode).toBe(409);
    expect(running.json()).toEqual(nothing);

    t.clock.now += 60 * MIN;
    expect((await retake(s.cookie, s.invitationId)).statusCode).toBe(200);
    const again = await retake(s.cookie, s.invitationId);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "A retake is already allowed." });
    expect((await retake(s.cookie, "not-a-uuid")).statusCode).toBe(404);
  });

  it("another workspace's invitation can't be given a retake", async () => {
    const a = await setup();
    const b = await setup();
    await startAndTimeOut(a.token);
    const res = await retake(b.cookie, a.invitationId);
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Invitation not found." });
    expect((await viewOf(a.cookie, a.invitationId)).retakesLeft).toBe(0);
  });
});
