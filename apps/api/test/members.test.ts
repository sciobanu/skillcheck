import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_PRIVACY_NOTICE } from "../src/attempts/service.js";
import { memberInvitations, memberships, users, workspaces } from "../src/db/schema.js";
import { testApp } from "./helpers/app.js";
import { rejectionText } from "./helpers/db.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const cookieOf = (res: Res) => {
  const c = res.cookies.find((x) => x.name === "sc_session");
  return c ? `sc_session=${c.value}` : "";
};
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;
const PASSWORD = "correct horse battery";

describe("members and workspaces", () => {
  let t: T;
  beforeAll(async () => {
    t = await testApp({}, {}, { autoConfirm: false });
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const lastMailTo = (email: string) => t.mailer.sent.filter((m) => m.to === email).at(-1)!;

  async function signup(email: string, over: Record<string, unknown> = {}, verified = true) {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Acme",
      name: "Ana",
      email,
      password: PASSWORD,
      acceptDpa: true,
      ...over,
    });
    expect(res.statusCode).toBe(201);
    if (verified) {
      const v = await call("POST", "/api/auth/verify", cookieOf(res), { token: tokenIn(lastMailTo(email).text) });
      expect(v.statusCode).toBe(200);
    }
    return { cookie: cookieOf(res), ...(res.json() as { userId: string; workspaceId: string }) };
  }
  const invite = (cookie: string, email: string) => call("POST", "/api/members/invite", cookie, { email });
  const inviteToken = (email: string) => tokenIn(lastMailTo(email).text);
  const me = async (cookie: string) => (await call("GET", "/api/me", cookie)).json();

  it("invites a new person who joins with name and password", async () => {
    const owner = await signup("owner1@example.com");
    const res = await invite(owner.cookie, "New.Person@Example.com");
    expect(res.statusCode).toBe(201);
    const mail = lastMailTo("new.person@example.com");
    expect(mail.text).toContain("http://localhost:5173/join?token=");
    const token = tokenIn(mail.text);

    // A new email needs name and password.
    expect((await call("POST", "/api/members/accept", undefined, { token })).statusCode).toBe(400);

    const acc = await call("POST", "/api/members/accept", undefined, {
      token,
      name: "Newbie",
      password: PASSWORD,
    });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toEqual({ workspaceId: owner.workspaceId });
    const cookie = cookieOf(acc);
    const m = await me(cookie);
    // The account starts unverified: whoever holds the link may not read this mailbox.
    expect(m.user).toMatchObject({ name: "Newbie", email: "new.person@example.com", emailVerified: false });
    expect(m.currentWorkspaceId).toBe(owner.workspaceId);
    expect(m.workspaces).toEqual([
      {
        id: owner.workspaceId,
        name: "Acme",
        isOwner: false,
        role: "member",
        privacyNotice: DEFAULT_PRIVACY_NOTICE,
        brandColor: "#4430f4",
        logoUrl: null,
        dpaAccepted: true,
      },
    ]);

    const list = await call("GET", "/api/members", owner.cookie);
    expect(list.json()).toEqual([
      { userId: owner.userId, name: "Ana", email: "owner1@example.com", isOwner: true, role: "owner", joinedAt: expect.any(String), emailConfirmed: true, twoFactor: false },
      { userId: m.user.id, name: "Newbie", email: "new.person@example.com", isOwner: false, role: "member", joinedAt: expect.any(String), emailConfirmed: false, twoFactor: false },
    ]);
    // A plain member can read the list too, once their email is confirmed: nothing works before that.
    const before = await call("GET", "/api/members", cookie);
    expect(before.statusCode).toBe(403);
    expect(before.json()).toEqual({ error: "Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one." });
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, m.user.id));
    expect((await call("GET", "/api/members", cookie)).statusCode).toBe(200);
  });

  it("an existing user joins a second workspace and can switch between them", async () => {
    const owner = await signup("owner2@example.com", { companyName: "Beta Corp" });
    const guest = await signup("guest2@example.com", { companyName: "Guest Ltd", name: "Gus" });
    await invite(owner.cookie, "guest2@example.com");
    const token = inviteToken("guest2@example.com");

    // Not signed in: 401, and the token is not consumed.
    const anon = await call("POST", "/api/members/accept", undefined, { token });
    expect(anon.statusCode).toBe(401);
    expect(anon.json().error).toBe("Sign in as guest2@example.com to accept this invitation.");

    // Signed in as somebody else: 403, still not consumed.
    const other = await signup("other2@example.com");
    const wrong = await call("POST", "/api/members/accept", other.cookie, { token });
    expect(wrong.statusCode).toBe(403);
    expect(wrong.json().error).toBe("This invitation is for another email address.");

    const acc = await call("POST", "/api/members/accept", guest.cookie, { token });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toEqual({ workspaceId: owner.workspaceId });
    let m = await me(guest.cookie);
    expect(m.currentWorkspaceId).toBe(owner.workspaceId);
    expect(m.workspaces.map((w: { id: string }) => w.id).sort()).toEqual(
      [guest.workspaceId, owner.workspaceId].sort(),
    );
    expect(m.workspaces.find((w: { id: string }) => w.id === owner.workspaceId).isOwner).toBe(false);

    const back = await call("POST", "/api/workspaces/current", guest.cookie, { workspaceId: guest.workspaceId });
    expect(back.statusCode).toBe(200);
    m = await me(guest.cookie);
    expect(m.currentWorkspaceId).toBe(guest.workspaceId);
    const mem = (await call("GET", "/api/members", guest.cookie)).json();
    expect(mem.map((x: { email: string }) => x.email)).toEqual(["guest2@example.com"]);
  });

  it("invite token is single-use", async () => {
    const owner = await signup("owner3@example.com");
    await invite(owner.cookie, "once3@example.com");
    const token = inviteToken("once3@example.com");
    const body = { token, name: "Once", password: PASSWORD };
    expect((await call("POST", "/api/members/accept", undefined, body)).statusCode).toBe(200);
    const again = await call("POST", "/api/members/accept", undefined, body);
    expect(again.statusCode).toBe(410);
    expect(again.json().error).toBe("This invitation is no longer valid.");
    const rows = await t.adminDb.select().from(users).where(eq(users.email, "once3@example.com"));
    expect(rows).toHaveLength(1);
    // An unknown token fails the same way.
    expect((await call("POST", "/api/members/accept", undefined, { ...body, token: "nope" })).statusCode).toBe(410);
  });

  it("an expired invite is rejected", async () => {
    const owner = await signup("owner3b@example.com");
    await invite(owner.cookie, "late3b@example.com");
    const token = inviteToken("late3b@example.com");
    const before = t.clock.now;
    t.clock.now += 8 * 24 * 3600 * 1000;
    try {
      const res = await call("POST", "/api/members/accept", undefined, { token, name: "Late", password: PASSWORD });
      expect(res.statusCode).toBe(410);
    } finally {
      t.clock.now = before;
    }
  });

  it("an owner or admin sends the invitation again to a member who hasn't confirmed their email", async () => {
    const owner = await signup("owner-remind@example.com", { companyName: "Remind Co" });
    await invite(owner.cookie, "late@example.com");
    const acc = await call("POST", "/api/members/accept", undefined, { token: inviteToken("late@example.com"), name: "Lena", password: PASSWORD });
    const lena = (await me(cookieOf(acc))).user.id as string;
    const resend = () => call("POST", `/api/members/${lena}/resend-invitation`, owner.cookie);

    t.clock.now += 60_000; // past the minute after the join's own confirmation email
    expect((await resend()).statusCode).toBe(202);
    const mail = lastMailTo("late@example.com");
    expect(mail.subject).toBe("Ana invited you to Remind Co on Vettora");
    expect(mail.text).toContain("http://localhost:5173/verify?token=");
    // The link confirms her address once she is signed in.
    expect((await call("POST", "/api/auth/verify", cookieOf(acc), { token: tokenIn(mail.text) })).statusCode).toBe(200);
    expect((await me(cookieOf(acc))).user.emailVerified).toBe(true);

    const again = await resend();
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "Lena has already confirmed their email." });
    // Someone outside the organization: not found.
    const other = await signup("owner-remind2@example.com", { companyName: "Other Co" });
    expect((await call("POST", `/api/members/${lena}/resend-invitation`, other.cookie)).statusCode).toBe(404);
    // A plain member can't.
    expect((await call("POST", `/api/members/${owner.userId}/resend-invitation`, cookieOf(acc))).statusCode).toBe(403);
  });

  it("resending to an unconfirmed member waits a minute between emails", async () => {
    const owner = await signup("owner-remind3@example.com", { companyName: "Wait Co" });
    await invite(owner.cookie, "slow@example.com");
    const acc = await call("POST", "/api/members/accept", undefined, { token: inviteToken("slow@example.com"), name: "Sol", password: PASSWORD });
    const sol = (await me(cookieOf(acc))).user.id as string;
    const soon = await call("POST", `/api/members/${sol}/resend-invitation`, owner.cookie);
    expect(soon.statusCode).toBe(429);
    expect(soon.json()).toEqual({ error: "An invitation went out a moment ago. Try again in a minute." });
  });

  it("unverified owner cannot invite", async () => {
    const owner = await signup("owner4@example.com", {}, false);
    const res = await invite(owner.cookie, "x4@example.com");
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("Confirm your email address to use Vettora. Open the link we sent you, or ask for a new one.");
    expect(t.mailer.sent.some((m) => m.to === "x4@example.com")).toBe(false);
    expect((await call("POST", "/api/members/invite", undefined, { email: "x4@example.com" })).statusCode).toBe(401);
  });

  it("refuses to invite someone who is already a member", async () => {
    const owner = await signup("owner4b@example.com");
    const res = await invite(owner.cookie, "OWNER4B@example.com");
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe("This person is already a member.");
  });

  it("GET /api/me lists only the caller's workspaces", async () => {
    const a = await signup("a5b@example.com", { companyName: "Alpha5b" });
    const b = await signup("b5b@example.com", { companyName: "Bravo5b" });
    // A workspace's own privacy notice is listed; without one, the default that candidates see.
    await t.adminDb
      .update(workspaces)
      .set({ privacyNotice: "Bravo keeps answers for six months." })
      .where(eq(workspaces.id, b.workspaceId));
    expect((await me(a.cookie)).workspaces).toEqual([
      {
        id: a.workspaceId,
        name: "Alpha5b",
        isOwner: true,
        role: "owner",
        privacyNotice: DEFAULT_PRIVACY_NOTICE,
        brandColor: "#4430f4",
        logoUrl: null,
        dpaAccepted: true,
      },
    ]);
    expect((await me(b.cookie)).workspaces).toEqual([
      {
        id: b.workspaceId,
        name: "Bravo5b",
        isOwner: true,
        role: "owner",
        privacyNotice: "Bravo keeps answers for six months.",
        brandColor: "#4430f4",
        logoUrl: null,
        dpaAccepted: true,
      },
    ]);
  });

  it("cannot switch to or read a workspace you are not a member of", async () => {
    const a = await signup("a5@example.com", { companyName: "Alpha" });
    const b = await signup("b5@example.com", { companyName: "Bravo" });
    const res = await call("POST", "/api/workspaces/current", a.cookie, { workspaceId: b.workspaceId });
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toBe("You are not a member of this organization.");
    expect((await me(a.cookie)).currentWorkspaceId).toBe(a.workspaceId);
    const list = (await call("GET", "/api/members", a.cookie)).json();
    expect(list.map((x: { email: string }) => x.email)).toEqual(["a5@example.com"]);
    // Another workspace's owner is simply not a member here.
    expect((await call("DELETE", `/api/members/${b.userId}`, a.cookie)).statusCode).toBe(404);
    expect((await call("POST", "/api/workspaces/current", undefined, { workspaceId: a.workspaceId })).statusCode).toBe(
      401,
    );
  });

  it("a member cannot remove others; owner cannot be removed; ownership can be handed over", async () => {
    const owner = await signup("owner6@example.com");
    const join = async (email: string) => {
      await invite(owner.cookie, email);
      const res = await call("POST", "/api/members/accept", undefined, {
        token: inviteToken(email),
        name: email.split("@")[0],
        password: PASSWORD,
      });
      const cookie = cookieOf(res);
      const userId = (await me(cookie)).user.id as string;
      await t.adminDb.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, userId));
      return { cookie, userId };
    };
    const m1 = await join("m1-6@example.com");
    const m2 = await join("m2-6@example.com");
    const m3 = await join("m3-6@example.com");
    const isMember = async (userId: string) =>
      (
        await t.adminDb
          .select()
          .from(memberships)
          .where(and(eq(memberships.workspaceId, owner.workspaceId), eq(memberships.userId, userId)))
      ).length === 1;

    // A member cannot remove someone else.
    const denied = await call("DELETE", `/api/members/${m2.userId}`, m1.cookie);
    expect(denied.statusCode).toBe(403);
    expect(denied.json().error).toBe("Only admins can do this.");
    expect(await isMember(m2.userId)).toBe(true);

    // Owner cannot be removed, by anyone, including themself.
    const own = await call("DELETE", `/api/members/${owner.userId}`, owner.cookie);
    expect(own.statusCode).toBe(403);
    expect(own.json().error).toBe("The owner can't be removed. Hand over ownership first.");
    expect((await call("DELETE", `/api/members/${owner.userId}`, m1.cookie)).statusCode).toBe(403);

    // Owner removes a member; a member removes themself.
    expect((await call("DELETE", `/api/members/${m2.userId}`, owner.cookie)).statusCode).toBe(204);
    expect(await isMember(m2.userId)).toBe(false);
    expect((await call("GET", "/api/members", m2.cookie)).statusCode).toBe(403);
    expect((await call("DELETE", `/api/members/${m1.userId}`, m1.cookie)).statusCode).toBe(204);
    expect(await isMember(m1.userId)).toBe(false);

    // Unknown target, bad id.
    const gone = await call("DELETE", `/api/members/${m2.userId}`, owner.cookie);
    expect(gone.statusCode).toBe(404);
    expect(gone.json().error).toBe("Member not found.");
    expect((await call("DELETE", "/api/members/not-a-uuid", owner.cookie)).statusCode).toBe(400);

    // Handover: only the owner, only to a member.
    const noOwn = await call("POST", "/api/workspaces/owner", m3.cookie, { userId: m3.userId, password: PASSWORD });
    expect(noOwn.statusCode).toBe(403);
    expect(noOwn.json().error).toBe("Only the owner can do this.");
    const stranger = await call("POST", "/api/workspaces/owner", owner.cookie, { userId: m1.userId, password: PASSWORD });
    expect(stranger.statusCode).toBe(404);
    expect(stranger.json().error).toBe("Member not found.");

    expect((await call("POST", "/api/workspaces/owner", owner.cookie, { userId: m3.userId, password: PASSWORD })).statusCode).toBe(200);
    const list = (await call("GET", "/api/members", owner.cookie)).json() as Array<{
      userId: string;
      isOwner: boolean;
    }>;
    expect(list.filter((x) => x.isOwner).map((x) => x.userId)).toEqual([m3.userId]);
    // The former owner is now an admin and may leave; the new owner may not.
    expect((await call("POST", "/api/workspaces/owner", owner.cookie, { userId: owner.userId, password: PASSWORD })).statusCode).toBe(403);
    expect((await call("DELETE", `/api/members/${m3.userId}`, m3.cookie)).statusCode).toBe(403);
    expect((await call("DELETE", `/api/members/${owner.userId}`, owner.cookie)).statusCode).toBe(204);
  });

  it("rejects control characters in names", async () => {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Acme",
      name: "Ana\r\nBcc: evil@example.com",
      email: "ctl@example.com",
      password: PASSWORD,
      acceptDpa: true,
    });
    expect(res.statusCode).toBe(400);
    expect(await t.adminDb.select().from(users).where(eq(users.email, "ctl@example.com"))).toHaveLength(0);
    const owner = await signup("owner7@example.com");
    await invite(owner.cookie, "ctl7@example.com");
    const acc = await call("POST", "/api/members/accept", undefined, {
      token: inviteToken("ctl7@example.com"),
      name: "Bob\nX",
      password: PASSWORD,
    });
    expect(acc.statusCode).toBe(400);
    // The failed attempt did not use the token up.
    const rows = await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.email, "ctl7@example.com"));
    expect(rows.map((r) => r.acceptedAt)).toEqual([null]);
  });

  it("the database allows only one owner per workspace", async () => {
    const owner = await signup("owner8@example.com");
    await invite(owner.cookie, "m8@example.com");
    const acc = await call("POST", "/api/members/accept", undefined, {
      token: inviteToken("m8@example.com"),
      name: "Mia",
      password: PASSWORD,
    });
    const memberId = (await me(cookieOf(acc))).user.id as string;
    expect(
      await rejectionText(
        t.adminDb
          .update(memberships)
          .set({ isOwner: true })
          .where(and(eq(memberships.workspaceId, owner.workspaceId), eq(memberships.userId, memberId))),
      ),
    ).toMatch(/unique|duplicate/i);
  });

  it("a handover to a member removed in the meantime fails and keeps exactly one owner", async () => {
    const owner = await signup("owner9@example.com");
    await invite(owner.cookie, "m9@example.com");
    const acc = await call("POST", "/api/members/accept", undefined, {
      token: inviteToken("m9@example.com"),
      name: "Max",
      password: PASSWORD,
    });
    const memberId = (await me(cookieOf(acc))).user.id as string;
    expect((await call("DELETE", `/api/members/${memberId}`, owner.cookie)).statusCode).toBe(204);
    const res = await call("POST", "/api/workspaces/owner", owner.cookie, { userId: memberId, password: PASSWORD });
    expect(res.statusCode).toBe(404);
    const rows = await t.adminDb.select().from(memberships).where(eq(memberships.workspaceId, owner.workspaceId));
    expect(rows.filter((r) => r.isOwner).map((r) => r.userId)).toEqual([owner.userId]);
  });
});
