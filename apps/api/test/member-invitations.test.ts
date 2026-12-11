import { Writable } from "node:stream";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createEmailToken, MEMBER_INVITE_TTL_MS } from "../src/auth/tokens.js";
import { signLink } from "../src/candidates/links.js";
import { memberInvitations, memberships, users, workspaces } from "../src/db/schema.js";
import { MailError, MemoryMailer, type Mail } from "../src/email/mailer.js";
import { runSweep } from "../src/jobs/sweep.js";
import { signInviteLink } from "../src/workspaces/invite-links.js";
import { testApp } from "./helpers/app.js";
import { PASSWORD, SECRET, takeKit } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };

const DAY = 24 * 3600 * 1000;
const GONE = { error: "This invitation is no longer valid." };
const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;
const tokenIn = (text: string) => new URL(/https?:\/\/\S+/.exec(text)![0]).searchParams.get("token")!;

/** Fails every send while `failing` is set, with a MailError like the real mailers throw. */
class FlakyMailer extends MemoryMailer {
  failing = false;
  override async send(m: Mail): Promise<void> {
    if (this.failing) throw new MailError({ code: "EENVELOPE", responseCode: 550, message: `rejected ${m.to}` });
    return super.send(m);
  }
}

describe("member invitations", () => {
  let t: T;
  const mailer = new FlakyMailer();
  const lines: string[] = [];
  let n = 0;
  beforeAll(async () => {
    const destination = new Writable({
      write(chunk, _enc, done) {
        lines.push(...String(chunk).split("\n").filter(Boolean));
        done();
      },
    });
    t = await testApp({}, { mailer, logger: { destination } }, { autoConfirm: false });
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, payload, headers: cookie ? { cookie } : {} });
  const mailsTo = (email: string) => mailer.sent.filter((m) => m.to === email);
  const invite = (cookie: string, email: string, role?: "admin" | "member") =>
    call("POST", "/api/members/invite", cookie, role ? { email, role } : { email });
  const list = async (cookie: string) => (await call("GET", "/api/members/invitations", cookie)).json() as Array<Record<string, unknown>>;
  const preview = (token: string) => call("GET", `/api/members/join-preview?token=${encodeURIComponent(token)}`);
  const accept = (token: string, cookie?: string) =>
    call("POST", "/api/members/accept", cookie, cookie ? { token } : { token, name: "Nia", password: PASSWORD });
  const rowOf = async (id: string) =>
    (await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.id, id)))[0];

  async function signup(name = "Ana", companyName = `Acme ${++n}`) {
    const email = `owner${++n}@example.test`;
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name, email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const out = { cookie: cookieOf(res), email, ...(res.json() as { userId: string; workspaceId: string }) };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.id, out.userId));
    return out;
  }
  /** A verified person who joined `owner`'s workspace with `role`. */
  async function join(owner: { cookie: string }, role: "admin" | "member", name = "Max") {
    const email = `joiner${++n}@example.test`;
    const res = await invite(owner.cookie, email, role);
    expect(res.statusCode).toBe(201);
    const acc = await call("POST", "/api/members/accept", undefined, { token: tokenIn(res.json().link), name, password: PASSWORD });
    expect(acc.statusCode).toBe(200);
    const [u] = await t.adminDb.update(users).set({ emailVerifiedAt: new Date(t.clock.now) }).where(eq(users.email, email)).returning();
    return { cookie: cookieOf(acc), userId: u!.id, email };
  }

  it("invite creates a pending invitation with role and returns a link", async () => {
    const owner = await signup("Ana", "Northwind");
    const res = await invite(owner.cookie, "Ada.Admin@Example.test", "admin");
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const expiresAt = new Date(t.clock.now + MEMBER_INVITE_TTL_MS).toISOString();
    expect(body).toEqual({
      invitation: {
        id: expect.any(String),
        email: "ada.admin@example.test",
        role: "admin",
        invitedBy: { id: owner.userId, name: "Ana" },
        sentAt: new Date(t.clock.now).toISOString(),
        expiresAt,
        state: "pending",
      },
      link: expect.stringMatching(/^http:\/\/localhost:5173\/join\?token=[A-Za-z0-9_-]{86}$/),
      emailSent: true,
    });
    const mail = mailsTo("ada.admin@example.test").at(-1)!;
    expect(mail.text).toContain(body.link);
    expect(mail.text).toContain("Northwind");
    expect(mail.text).toContain("as an admin");
    expect(mail.text).toContain(new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(t.clock.now + MEMBER_INVITE_TTL_MS));
    expect(await list(owner.cookie)).toEqual([body.invitation]);

    // Without a role it is a member invitation.
    const plain = await invite(owner.cookie, "plain@example.test");
    expect(plain.statusCode).toBe(201);
    expect(plain.json().invitation.role).toBe("member");
    expect(mailsTo("plain@example.test").at(-1)!.text).toContain("as a member");

    // The link shows who invited whom, to what.
    expect((await preview(tokenIn(body.link))).json()).toEqual({
      organization: "Northwind",
      inviter: "Ana",
      role: "admin",
      email: "ada.admin@example.test",
    });
    // The copied link is the emailed one.
    const copied = await call("GET", `/api/members/invitations/${body.invitation.id}/link`, owner.cookie);
    expect(copied.json()).toEqual({ link: body.link });
  });

  it("member inviting an admin gets 403", async () => {
    const owner = await signup();
    const member = await join(owner, "member");
    const res = await invite(member.cookie, "boss@example.test", "admin");
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: "Only admins can invite admins." });
    expect(mailsTo("boss@example.test")).toHaveLength(0);
    expect((await invite(member.cookie, "peer@example.test", "member")).statusCode).toBe(201);
    // An admin may invite admins.
    const admin = await join(owner, "admin");
    expect((await invite(admin.cookie, "boss@example.test", "admin")).statusCode).toBe(201);
    // Members see the list, everybody's invitations included.
    expect((await list(member.cookie)).map((i) => i.email).sort()).toEqual(["boss@example.test", "peer@example.test"]);
  });

  it("member can cancel own invitation but not another's (403)", async () => {
    const owner = await signup();
    const member = await join(owner, "member");
    const admin = await join(owner, "admin");
    const mine = (await invite(member.cookie, "mine@example.test")).json().invitation.id as string;
    const theirs = (await invite(owner.cookie, "theirs@example.test")).json().invitation.id as string;

    for (const [method, url] of [
      ["DELETE", `/api/members/invitations/${theirs}`],
      ["POST", `/api/members/invitations/${theirs}/resend`],
      ["GET", `/api/members/invitations/${theirs}/link`],
    ] as const) {
      const res = await call(method, url, member.cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Only admins can change invitations sent by others." });
    }
    // Re-inviting someone another person invited is the same change.
    expect((await invite(member.cookie, "theirs@example.test")).statusCode).toBe(403);
    expect((await rowOf(theirs))!.revokedAt).toBeNull();

    expect((await call("GET", `/api/members/invitations/${mine}/link`, member.cookie)).statusCode).toBe(200);
    expect((await call("POST", `/api/members/invitations/${mine}/resend`, member.cookie)).statusCode).toBe(200);
    expect((await call("DELETE", `/api/members/invitations/${mine}`, member.cookie)).statusCode).toBe(204);
    expect((await rowOf(mine))!.revokedAt).not.toBeNull();
    // An admin acts on any invitation.
    expect((await call("DELETE", `/api/members/invitations/${theirs}`, admin.cookie)).statusCode).toBe(204);
    expect(await list(owner.cookie)).toEqual([]);
    // A cancelled invitation is gone for every action.
    const again = await call("DELETE", `/api/members/invitations/${theirs}`, owner.cookie);
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: "Invitation not found." });
  });

  it("member can't act on an invitation they sent once an admin raised it to admin", async () => {
    const owner = await signup();
    const member = await join(owner, "member");
    const admin = await join(owner, "admin");
    const id = (await invite(member.cookie, "raised@example.test")).json().invitation.id as string;
    const raised = await invite(admin.cookie, "raised@example.test", "admin");
    expect(raised.statusCode).toBe(200);
    // The original inviter stays.
    expect(raised.json().invitation).toMatchObject({ id, role: "admin", invitedBy: { id: member.userId } });

    const sent = mailsTo("raised@example.test").length;
    for (const [method, url] of [
      ["POST", `/api/members/invitations/${id}/resend`],
      ["GET", `/api/members/invitations/${id}/link`],
      ["DELETE", `/api/members/invitations/${id}`],
    ] as const) {
      const res = await call(method, url, member.cookie);
      expect(res.statusCode).toBe(403);
      expect(res.json()).toEqual({ error: "Only admins can do this." });
    }
    // Inviting the address again (as a member) is the same change.
    const again = await invite(member.cookie, "raised@example.test");
    expect(again.statusCode).toBe(403);
    expect(again.json()).toEqual({ error: "Only admins can do this." });
    expect(mailsTo("raised@example.test")).toHaveLength(sent);
    expect(await rowOf(id)).toMatchObject({ role: "admin", revokedAt: null });
    // Admins and the owner still can.
    expect((await call("GET", `/api/members/invitations/${id}/link`, admin.cookie)).statusCode).toBe(200);
    expect((await call("DELETE", `/api/members/invitations/${id}`, owner.cookie)).statusCode).toBe(204);
  });

  it("re-inviting a pending email updates role and resends, no duplicate row", async () => {
    const owner = await signup();
    const admin = await join(owner, "admin", "Ada");
    const first = (await invite(owner.cookie, "twice@example.test", "member")).json();
    t.clock.now += DAY;
    const res = await invite(admin.cookie, "TWICE@example.test", "admin");
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      invitation: {
        ...first.invitation,
        role: "admin",
        // The original inviter stays; the dates are those of the new email.
        sentAt: new Date(t.clock.now).toISOString(),
        expiresAt: new Date(t.clock.now + MEMBER_INVITE_TTL_MS).toISOString(),
      },
      link: first.link,
      emailSent: true,
    });
    expect(mailsTo("twice@example.test")).toHaveLength(2);
    expect(mailsTo("twice@example.test").at(-1)!.text).toContain("as an admin");
    const rows = await t.adminDb.select().from(memberInvitations).where(eq(memberInvitations.email, "twice@example.test"));
    expect(rows).toHaveLength(1);
  });

  it("an existing member can't be invited", async () => {
    const owner = await signup();
    const member = await join(owner, "member");
    const res = await invite(owner.cookie, member.email.toUpperCase());
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: "This person is already a member." });
  });

  it("mail failure returns emailSent false and state not_sent, no 500", async () => {
    const owner = await signup();
    lines.length = 0;
    mailer.failing = true;
    let res;
    try {
      res = await invite(owner.cookie, "bounce@example.test");
    } finally {
      mailer.failing = false;
    }
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({ emailSent: false, invitation: { sentAt: null, state: "not_sent" } });
    expect(await list(owner.cookie)).toEqual([body.invitation]);
    // Only codes are logged, never the address.
    const logged = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.severity === "ERROR");
    expect(logged).toEqual([
      expect.objectContaining({ message: "member invitation email failed", code: "EENVELOPE", responseCode: 550, invitationId: body.invitation.id }),
    ]);
    expect(lines.join("\n")).not.toContain("bounce@example.test");

    // Resend failing again: still not sent, still 200.
    mailer.failing = true;
    try {
      res = await call("POST", `/api/members/invitations/${body.invitation.id}/resend`, owner.cookie);
    } finally {
      mailer.failing = false;
    }
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ emailSent: false, invitation: { state: "not_sent", sentAt: null } });

    t.clock.now += 3 * DAY;
    res = await call("POST", `/api/members/invitations/${body.invitation.id}/resend`, owner.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      emailSent: true,
      invitation: {
        ...body.invitation,
        sentAt: new Date(t.clock.now).toISOString(),
        expiresAt: new Date(t.clock.now + MEMBER_INVITE_TTL_MS).toISOString(),
        state: "pending",
      },
    });
    expect(mailsTo("bounce@example.test")).toHaveLength(1);
  });

  it("copied link works after resend and fails after cancel/accept/expiry with 410", async () => {
    const owner = await signup();
    const id = (await invite(owner.cookie, "late@example.test")).json().invitation.id as string;
    const { link } = (await call("GET", `/api/members/invitations/${id}/link`, owner.cookie)).json();
    const token = tokenIn(link);
    expect((await preview(token)).statusCode).toBe(200);

    // Expired: the listing says so, the link is gone.
    t.clock.now += MEMBER_INVITE_TTL_MS + 1000;
    expect((await list(owner.cookie)).map((i) => i.state)).toEqual(["expired"]);
    for (const res of [await preview(token), await accept(token)]) {
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual(GONE);
    }
    // A resend brings the same link back.
    expect((await call("POST", `/api/members/invitations/${id}/resend`, owner.cookie)).statusCode).toBe(200);
    expect((await preview(token)).statusCode).toBe(200);

    // Cancelled.
    expect((await call("DELETE", `/api/members/invitations/${id}`, owner.cookie)).statusCode).toBe(204);
    for (const res of [await preview(token), await accept(token)]) {
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual(GONE);
    }
    expect(await t.adminDb.select().from(users).where(eq(users.email, "late@example.test"))).toHaveLength(0);

    // Accepted: used once, then gone.
    const other = tokenIn((await invite(owner.cookie, "once@example.test")).json().link);
    expect((await accept(other)).statusCode).toBe(200);
    for (const res of [await preview(other), await accept(other)]) {
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual(GONE);
    }
    expect(await list(owner.cookie)).toEqual([]);

    // Garbage, and a valid MAC over an unknown invitation, read the same.
    for (const bad of ["nope", signInviteLink(SECRET, owner.workspaceId, crypto.randomUUID())]) {
      expect((await preview(bad)).json()).toEqual(GONE);
      expect((await accept(bad)).json()).toEqual(GONE);
    }
  });

  it("candidate token is rejected by /join-preview and accept", async () => {
    const owner = await signup();
    const id = (await invite(owner.cookie, "keys@example.test")).json().invitation.id as string;
    // Same ids, candidate key.
    const candidateToken = signLink(SECRET, owner.workspaceId, id);
    for (const res of [await preview(candidateToken), await accept(candidateToken)]) {
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual(GONE);
    }
    expect((await rowOf(id))!.acceptedAt).toBeNull();

    // And a member token is no candidate link.
    const { setup, take } = takeKit(() => t);
    const s = await setup();
    expect((await take(s.token)).statusCode).toBe(200);
    expect((await take(signInviteLink(SECRET, s.workspaceId, s.invitationId))).statusCode).toBe(404);
  });

  it("account created from an invitation is unverified", async () => {
    const owner = await signup();
    const token = tokenIn((await invite(owner.cookie, "fresh@example.test", "admin")).json().link);
    const acc = await call("POST", "/api/members/accept", undefined, { token, name: "Fresh", password: PASSWORD });
    expect(acc.statusCode).toBe(200);
    expect(acc.json()).toEqual({ workspaceId: owner.workspaceId });
    const me = (await call("GET", "/api/me", cookieOf(acc))).json();
    expect(me.user).toMatchObject({ email: "fresh@example.test", emailVerified: false });
    // Joined at once, with the invited role.
    expect(me.currentWorkspaceId).toBe(owner.workspaceId);
    expect(me.workspaces).toEqual([expect.objectContaining({ id: owner.workspaceId, role: "admin" })]);
    // The sign-up verification email, which verifies the account.
    const verify = mailsTo("fresh@example.test").at(-1)!;
    expect(verify.subject).toBe("Confirm your Vettora email");
    expect((await call("POST", "/api/auth/verify", cookieOf(acc), { token: tokenIn(verify.text) })).statusCode).toBe(200);
    expect((await call("GET", "/api/me", cookieOf(acc))).json().user.emailVerified).toBe(true);
  });

  it("existing member accepting keeps their role and the invitation is marked accepted", async () => {
    const owner = await signup();
    const admin = await join(owner, "admin");
    // Invited as a member before joining another way (rows written directly: the API refuses members).
    const [row] = await t.adminDb
      .insert(memberInvitations)
      .values({
        workspaceId: owner.workspaceId,
        email: admin.email,
        role: "member",
        invitedBy: owner.userId,
        sentAt: new Date(t.clock.now),
        expiresAt: new Date(t.clock.now + DAY),
      })
      .returning();
    const token = signInviteLink(SECRET, owner.workspaceId, row!.id);
    // An existing account must be signed in as itself.
    expect((await call("POST", "/api/members/accept", undefined, { token })).statusCode).toBe(401);
    expect((await accept(token, owner.cookie)).statusCode).toBe(403);
    const res = await accept(token, admin.cookie);
    expect(res.statusCode).toBe(200);
    const [m] = await t.adminDb
      .select()
      .from(memberships)
      .where(and(eq(memberships.workspaceId, owner.workspaceId), eq(memberships.userId, admin.userId)));
    expect(m!.role).toBe("admin");
    expect((await rowOf(row!.id))!.acceptedAt?.getTime()).toBe(t.clock.now);
  });

  it("an existing user from another workspace joins with the invited role", async () => {
    const owner = await signup();
    const other = await signup("Gus");
    const token = tokenIn((await invite(owner.cookie, other.email, "admin")).json().link);
    expect((await accept(token, other.cookie)).statusCode).toBe(200);
    const me = (await call("GET", "/api/me", other.cookie)).json();
    expect(me.currentWorkspaceId).toBe(owner.workspaceId);
    expect(me.workspaces.find((w: { id: string }) => w.id === owner.workspaceId).role).toBe("admin");
  });

  it("legacy emailed links keep working until they expire", async () => {
    const owner = await signup("Ana", "Legacy Co");
    const legacy = await createEmailToken(
      t.adminDb,
      "member_invite",
      { email: "old@example.test", workspaceId: owner.workspaceId, invitedBy: owner.userId },
      MEMBER_INVITE_TTL_MS,
      t.clock.now,
    );
    expect((await preview(legacy)).json()).toEqual({
      organization: "Legacy Co",
      inviter: "Ana",
      role: "member",
      email: "old@example.test",
    });
    const acc = await accept(legacy);
    expect(acc.statusCode).toBe(200);
    const me = (await call("GET", "/api/me", cookieOf(acc))).json();
    expect(me.user.emailVerified).toBe(false);
    expect(me.workspaces).toEqual([expect.objectContaining({ id: owner.workspaceId, role: "member" })]);
    expect(mailsTo("old@example.test").at(-1)!.subject).toBe("Confirm your Vettora email");
    for (const res of [await preview(legacy), await accept(legacy)]) {
      expect(res.statusCode).toBe(410);
      expect(res.json()).toEqual(GONE);
    }
  });

  it("a blocked organization's invitation can't be accepted", async () => {
    const owner = await signup();
    const token = tokenIn((await invite(owner.cookie, "blocked@example.test")).json().link);
    await t.adminDb.update(workspaces).set({ status: "blocked" }).where(eq(workspaces.id, owner.workspaceId));
    expect((await preview(token)).json()).toEqual(GONE);
    const res = await accept(token);
    expect(res.statusCode).toBe(403);
    expect(await t.adminDb.select().from(users).where(eq(users.email, "blocked@example.test"))).toHaveLength(0);
  });

  it("invitations of another workspace are invisible (RLS)", async () => {
    const a = await signup();
    const b = await signup();
    const id = (await invite(a.cookie, "only-a@example.test")).json().invitation.id as string;
    expect(await list(b.cookie)).toEqual([]);
    for (const [method, url] of [
      ["POST", `/api/members/invitations/${id}/resend`],
      ["GET", `/api/members/invitations/${id}/link`],
      ["DELETE", `/api/members/invitations/${id}`],
    ] as const) {
      const res = await call(method, url, b.cookie);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Invitation not found." });
    }
    expect((await rowOf(id))!.revokedAt).toBeNull();
    // A link signed for B with A's invitation id finds nothing.
    expect((await preview(signInviteLink(SECRET, b.workspaceId, id))).json()).toEqual(GONE);
  });

  it("a never-sent invitation past its expiry is listed as expired and its link is gone", async () => {
    const owner = await signup();
    mailer.failing = true;
    let id: string;
    try {
      id = (await invite(owner.cookie, "unsent-old@example.test")).json().invitation.id as string;
    } finally {
      mailer.failing = false;
    }
    expect((await list(owner.cookie)).map((i) => i.state)).toEqual(["not_sent"]);
    t.clock.now += MEMBER_INVITE_TTL_MS + 1000;
    expect((await list(owner.cookie)).map((i) => i.state)).toEqual(["expired"]);
    const res = await call("GET", `/api/members/invitations/${id}/link`, owner.cookie);
    expect(res.statusCode).toBe(410);
    expect(res.json()).toEqual(GONE);
    // Resend still works on an expired row.
    expect((await call("POST", `/api/members/invitations/${id}/resend`, owner.cookie)).statusCode).toBe(200);
  });

  it("expired invitations are listed for 30 days", async () => {
    const owner = await signup();
    const id = (await invite(owner.cookie, "old30@example.test")).json().invitation.id as string;
    // Moved back in time rather than the clock forward: the session would expire first.
    const expireAgo = (days: number) =>
      t.adminDb.update(memberInvitations).set({ expiresAt: new Date(t.clock.now - days * DAY) }).where(eq(memberInvitations.id, id));
    await expireAgo(29);
    expect((await list(owner.cookie)).map((i) => i.state)).toEqual(["expired"]);
    await expireAgo(31);
    expect(await list(owner.cookie)).toEqual([]);
  });

  it("sweep deletes expired/accepted/revoked rows older than 30 days", async () => {
    const owner = await signup();
    const ids = {
      expired: (await invite(owner.cookie, "sw-expired@example.test")).json().invitation.id as string,
      accepted: (await invite(owner.cookie, "sw-accepted@example.test")).json().invitation.id as string,
      revoked: (await invite(owner.cookie, "sw-revoked@example.test")).json().invitation.id as string,
      fresh: "",
    };
    const acceptedLink = (await call("GET", `/api/members/invitations/${ids.accepted}/link`, owner.cookie)).json().link;
    expect((await accept(tokenIn(acceptedLink))).statusCode).toBe(200);
    expect((await call("DELETE", `/api/members/invitations/${ids.revoked}`, owner.cookie)).statusCode).toBe(204);
    const sweep = () =>
      runSweep({ db: t.db, mailer, appUrl: "http://localhost:5173", now: () => t.clock.now, log: { info: () => {}, error: () => {} } });

    t.clock.now += 29 * DAY;
    ids.fresh = (await invite(owner.cookie, "sw-fresh@example.test")).json().invitation.id as string;
    await sweep();
    for (const id of Object.values(ids)) expect(await rowOf(id)).toBeDefined();

    // 30 days after acceptance, revocation and expiry; the fresh one is still pending.
    t.clock.now += MEMBER_INVITE_TTL_MS + 2 * DAY;
    // Other tests' old rows go too: the clock is shared.
    expect((await sweep()).memberInvitationsDeleted).toBeGreaterThanOrEqual(3);
    expect(await rowOf(ids.expired)).toBeUndefined();
    expect(await rowOf(ids.accepted)).toBeUndefined();
    expect(await rowOf(ids.revoked)).toBeUndefined();
    expect(await rowOf(ids.fresh)).toBeDefined();
  });
});
