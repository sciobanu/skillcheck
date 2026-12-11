import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { companyInvitations, platformEvents, users } from "../src/db/schema.js";
import { runSweep } from "../src/jobs/sweep.js";
import type { CompanyInvitation } from "../src/platform/company-invites.js";
import { testApp } from "./helpers/app.js";
import { keepPlatformOpen, unlockPlatform } from "./helpers/platform.js";
import { PASSWORD } from "./helpers/take.js";

type T = Awaited<ReturnType<typeof testApp>>;
type Res = { cookies: Array<{ name: string; value: string }> };
const cookieOf = (res: Res) => `sc_session=${res.cookies.find((x) => x.name === "sc_session")!.value}`;

const DAY = 24 * 3600 * 1000;
const NOW = Date.UTC(2026, 11, 10, 12);

describe("company invitations", () => {
  let t: T;
  let ops: string;
  let other: string;

  beforeAll(async () => {
    t = await testApp({ platformAdminEmails: ["ops@example.test"] }, {}, { autoConfirm: false });
    t.clock.now = NOW;
    ops = await signup("ops@example.test", "Vettora Ops");
    await unlockPlatform(t, ops);
    other = await signup("someone@example.test", "Other Co");
  });
  afterAll(() => t.close());

  const call = (method: "GET" | "POST" | "DELETE", url: string, cookie?: string, payload?: object) =>
    t.app.inject({ method, url, headers: cookie ? { cookie } : {}, payload });

  async function signup(email: string, companyName: string) {
    const res = await call("POST", "/api/auth/signup", undefined, { companyName, name: "Ada Owner", email, password: PASSWORD, acceptDpa: true });
    expect(res.statusCode).toBe(201);
    const { userId } = res.json() as { userId: string };
    await t.adminDb.update(users).set({ emailVerifiedAt: new Date(NOW) }).where(eq(users.id, userId));
    return cookieOf(res);
  }
  const invite = (body: object) => call("POST", "/api/platform/company-invitations", ops, body);
  const linkIn = (to: string) => {
    const mail = [...t.mailer.sent].reverse().find((m) => m.to === to)!;
    return /\/signup\?invite=([A-Za-z0-9_-]+)/.exec(mail.text)![1]!;
  };
  const list = async () => (await call("GET", "/api/platform/company-invitations", ops)).json() as CompanyInvitation[];
  const rowOf = async (email: string) => (await list()).find((i) => i.email === email)!;

  it("only the platform admin can list or send them", async () => {
    expect((await call("GET", "/api/platform/company-invitations", other)).statusCode).toBe(403);
    expect((await call("POST", "/api/platform/company-invitations", other, { email: "x@example.test", companyName: "X" })).statusCode).toBe(403);
    expect((await call("GET", "/api/platform/company-invitations")).statusCode).toBe(401);
  });

  it("sends the branded email with a sign-up link and logs only the company name", async () => {
    const res = await invite({ email: "Jordan@Brightwave.example", contactName: "Jordan", companyName: "Brightwave Retail" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ emailSent: true, created: true, invitation: { status: "pending", email: "jordan@brightwave.example" } });

    const mail = t.mailer.sent.at(-1)!;
    expect(mail.to).toBe("jordan@brightwave.example");
    expect(mail.subject).toBe("You're invited to set up Brightwave Retail on Vettora");
    expect(mail.text).toContain("Hi Jordan,");
    expect(mail.text).toContain("favorite AI tool");
    expect(mail.text).toMatch(/works until 17 December 2026/);
    const token = linkIn("jordan@brightwave.example");
    expect(mail.html).toContain(`/signup?invite=${token}`);
    expect(mail.html).toContain("Create your organization");

    const events = await t.adminDb.select().from(platformEvents).where(eq(platformEvents.kind, "platform.company_invited"));
    expect(events.map((e) => e.detail)).toEqual(["Brightwave Retail"]);
    expect(JSON.stringify(events)).not.toMatch(/jordan/i);
  });

  it("the link previews the invited address and company for the sign-up form", async () => {
    const token = linkIn("jordan@brightwave.example");
    const res = await call("GET", `/api/company-invite/preview?token=${token}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ email: "jordan@brightwave.example", contactName: "Jordan", companyName: "Brightwave Retail" });
    const bad = await call("GET", `/api/company-invite/preview?token=${token.slice(0, -2)}xx`);
    expect(bad.statusCode).toBe(400);
  });

  it("the greeting falls back without a first name", async () => {
    await invite({ email: "noname@example.test", companyName: "Nameless Ltd" });
    expect(t.mailer.sent.at(-1)!.text).toMatch(/^Hi there,/);
  });

  it("an address that already has an account is refused", async () => {
    const res = await invite({ email: "someone@example.test", companyName: "Other Co" });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toMatchObject({ error: "This email already has a Vettora account." });
  });

  it("inviting the same address again updates the open invitation", async () => {
    await invite({ email: "again@example.test", contactName: "Sam", companyName: "First Name Co" });
    const res = await invite({ email: "again@example.test", contactName: "Sam", companyName: "Renamed Co" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ created: false });
    const rows = await t.adminDb.select().from(companyInvitations).where(eq(companyInvitations.email, "again@example.test"));
    expect(rows.map((r) => r.companyName)).toEqual(["Renamed Co"]);
  });

  it("signing up through the link with the invited address joins and counts as verified", async () => {
    const before = t.mailer.sent.length;
    const token = linkIn("jordan@brightwave.example");
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Brightwave Retail",
      name: "Jordan Reyes",
      email: "jordan@brightwave.example",
      password: PASSWORD,
      acceptDpa: true,
      invite: token,
    });
    expect(res.statusCode).toBe(201);
    const { userId, workspaceId } = res.json() as { userId: string; workspaceId: string };
    const [user] = await t.adminDb.select().from(users).where(eq(users.id, userId));
    expect(user!.emailVerifiedAt).not.toBeNull();
    // No verification email.
    expect(t.mailer.sent.length).toBe(before);
    const row = await rowOf("jordan@brightwave.example");
    expect(row.status).toBe("joined");
    const [stored] = await t.adminDb.select().from(companyInvitations).where(eq(companyInvitations.id, row.id));
    expect(stored!.workspaceId).toBe(workspaceId);
    const [signed] = await t.adminDb.select().from(platformEvents).where(eq(platformEvents.userId, userId));
    expect(signed).toMatchObject({ kind: "account.signed_up", detail: "invited" });
    // The link is used up.
    expect((await call("GET", `/api/company-invite/preview?token=${token}`)).statusCode).toBe(400);
  });

  it("signing up through the link with another address is an ordinary sign-up", async () => {
    await invite({ email: "invited@example.test", contactName: "Lea", companyName: "Lea Co" });
    const token = linkIn("invited@example.test");
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Lea Co",
      name: "Lea",
      email: "different@example.test",
      password: PASSWORD,
      acceptDpa: true,
      invite: token,
    });
    expect(res.statusCode).toBe(201);
    const [user] = await t.adminDb.select().from(users).where(eq(users.email, "different@example.test"));
    expect(user!.emailVerifiedAt).toBeNull();
    expect(t.mailer.sent.at(-1)!.to).toBe("different@example.test");
    expect((await rowOf("invited@example.test")).status).toBe("pending");
  });

  it("a bad invite token doesn't stop the sign-up", async () => {
    const res = await call("POST", "/api/auth/signup", undefined, {
      companyName: "Plain Co",
      name: "Pat",
      email: "plain@example.test",
      password: PASSWORD,
      acceptDpa: true,
      invite: "not-a-real-token",
    });
    expect(res.statusCode).toBe(201);
  });

  it("resend keeps the link and extends it; cancel stops it", async () => {
    await invite({ email: "resend@example.test", companyName: "Resend Co" });
    const first = linkIn("resend@example.test");
    const row = await rowOf("resend@example.test");
    t.clock.now = NOW + 2 * DAY;
    await keepPlatformOpen(t);
    const res = await call("POST", `/api/platform/company-invitations/${row.id}/resend`, ops);
    expect(res.statusCode).toBe(200);
    expect(linkIn("resend@example.test")).toBe(first);
    expect((res.json() as { invitation: CompanyInvitation }).invitation.expiresAt).toBe(NOW + 9 * DAY);

    expect((await call("DELETE", `/api/platform/company-invitations/${row.id}`, ops)).statusCode).toBe(204);
    expect((await rowOf("resend@example.test")).status).toBe("cancelled");
    expect((await call("GET", `/api/company-invite/preview?token=${first}`)).statusCode).toBe(400);
    expect((await call("POST", `/api/platform/company-invitations/${row.id}/resend`, ops)).statusCode).toBe(404);
    expect((await call("DELETE", `/api/platform/company-invitations/${row.id}`, ops)).statusCode).toBe(404);
    t.clock.now = NOW;
  });

  it("an expired link stops working and lists as expired", async () => {
    await invite({ email: "late@example.test", companyName: "Late Co" });
    const token = linkIn("late@example.test");
    t.clock.now = NOW + 8 * DAY;
    await keepPlatformOpen(t);
    expect((await call("GET", `/api/company-invite/preview?token=${token}`)).statusCode).toBe(400);
    expect((await rowOf("late@example.test")).status).toBe("expired");
    t.clock.now = NOW;
  });

  it("a failed send lists the invitation as not sent", async () => {
    const spy = vi.spyOn(t.mailer, "send").mockRejectedValueOnce(Object.assign(new Error("down"), { code: "ECONNECTION" }));
    const res = await invite({ email: "bounce@example.test", companyName: "Bounce Co" });
    spy.mockRestore();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ emailSent: false, invitation: { status: "not_sent" } });
  });

  it("row-level security: no context sees nothing, a link context sees only its own row", async () => {
    const all = await t.adminDb.select().from(companyInvitations);
    expect(all.length).toBeGreaterThan(2);
    await t.db.transaction(async (tx) => {
      expect(await tx.select().from(companyInvitations)).toEqual([]);
      await tx.execute(sql`select set_config('app.company_invitation_id', ${all[0]!.id}, true)`);
      expect((await tx.select().from(companyInvitations)).map((r) => r.id)).toEqual([all[0]!.id]);
    });
  });

  it("the sweep deletes invitations accepted, cancelled or expired more than 3 months ago", async () => {
    const before = (await t.adminDb.select().from(companyInvitations)).length;
    t.clock.now = NOW + 100 * DAY;
    const report = await runSweep({ db: t.db, mailer: t.mailer, appUrl: "http://localhost", now: () => t.clock.now, log: t.app.log } as never);
    t.clock.now = NOW;
    expect(report.companyInvitationsPurged).toBe(before);
    expect(await t.adminDb.select().from(companyInvitations)).toEqual([]);
  });
});
