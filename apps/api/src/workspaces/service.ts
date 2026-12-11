import { randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { and, asc, desc, eq, gt, isNull, lt, or } from "drizzle-orm";
import { findUserByEmail, isUniqueViolation, sendVerificationEmail, type AuthDeps } from "../auth/service.js";
import { consumeEmailToken, MEMBER_INVITE_TTL_MS, peekEmailToken } from "../auth/tokens.js";
import { withContext, withUser, withWorkspace, type Db, type Tx } from "../db/client.js";
import {
  candidates,
  emailTokens,
  memberInvitations,
  memberships,
  projects,
  referrals,
  usage,
  users,
  workspaces,
} from "../db/schema.js";
import { eraseCandidate } from "../candidates/service.js";
import { memberConfirm, memberInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { isWorkspaceActive, NOT_ADMIN, roleOf, WORKSPACE_BLOCKED, type Role } from "../http/session.js";
import { inviteUrl, readInviteLink, signInviteLink } from "./invite-links.js";

const NOT_OWNER = "Only the owner can do this.";
const NOT_FOUND = "Member not found.";

export type Member = {
  userId: string;
  name: string;
  email: string;
  isOwner: boolean;
  role: Role;
  joinedAt: string;
  /** False until the member opens the confirmation link: until then they can't use the app. */
  emailConfirmed: boolean;
  /** Two-step verification is on (shown to owners and admins only). */
  twoFactor?: boolean;
};

export async function listMembers(deps: AuthDeps, workspaceId: string): Promise<Member[]> {
  const rows = await withWorkspace(deps.db, workspaceId, (tx) =>
    tx
      .select({
        userId: users.id,
        name: users.name,
        email: users.email,
        isOwner: memberships.isOwner,
        role: memberships.role,
        joinedAt: memberships.createdAt,
        confirmedAt: users.emailVerifiedAt,
        twoFactorAt: users.totpEnabledAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId))
      .orderBy(asc(memberships.createdAt)),
  );
  return rows.map(({ confirmedAt, twoFactorAt, ...m }) => ({
    ...m,
    role: roleOf(m),
    joinedAt: m.joinedAt.toISOString(),
    emailConfirmed: confirmedAt !== null,
    twoFactor: twoFactorAt !== null,
  }));
}

const RESEND_REFUSED = {
  wait: "An invitation went out a moment ago. Try again in a minute.",
  daily: "This member got several invitations today. Try again tomorrow.",
  ceiling: "Emails are paused for today. Try again tomorrow.",
} as const;

/**
 * Sends a member of this organization who hasn't confirmed their email the invitation again, with a confirmation link
 * (their member invitation was used up when they joined). For owners and admins; the per-account email limits apply.
 */
export async function resendMemberConfirmation(deps: AuthDeps, workspaceId: string, senderName: string, userId: string): Promise<void> {
  const found = await withWorkspace(deps.db, workspaceId, async (tx) => {
    const [row] = await tx
      .select({ email: users.email, name: users.name, confirmedAt: users.emailVerifiedAt, workspace: workspaces.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
    return row;
  });
  if (!found) throw new HttpError(404, "Member not found.");
  if (found.confirmedAt) throw new HttpError(409, `${found.name} has already confirmed their email.`);
  const claim = await sendVerificationEmail(deps, userId, found.email, (link) => memberConfirm(found.workspace, senderName, link));
  if (claim !== "ok") throw new HttpError(429, RESEND_REFUSED[claim]);
}

const DAY_MS = 24 * 3600 * 1000;
/** Expired invitations stay listed (with Resend) this long; the sweep deletes them, and used ones, after it. */
const INVITATION_KEEP_MS = 30 * DAY_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const NO_INVITATION = "Invitation not found.";
const NOT_YOURS = "Only admins can change invitations sent by others.";

export type InviteRole = "admin" | "member";

/** The invitation services also sign links (with the session secret) and log failed sends. */
/** `secrets`: linkSecrets(config); the first signs. */
export type InviteDeps = AuthDeps & { secrets: readonly string[]; log: { error(fields: object, message: string): void } };

export type Invitation = {
  id: string;
  email: string;
  role: InviteRole;
  invitedBy: { id: string; name: string };
  sentAt: string | null;
  expiresAt: string;
  state: "pending" | "not_sent" | "expired";
};

type InvitationRow = typeof memberInvitations.$inferSelect;

const roleOfInvitation = (row: { role: string }): InviteRole => (row.role === "admin" ? "admin" : "member");

/** Neither accepted nor cancelled: the only rows that can be listed, sent, copied, cancelled or accepted. */
const isOpen = () => and(isNull(memberInvitations.acceptedAt), isNull(memberInvitations.revokedAt));

function view(row: InvitationRow, inviterName: string, now: number): Invitation {
  return {
    id: row.id,
    email: row.email,
    role: roleOfInvitation(row),
    invitedBy: { id: row.invitedBy, name: inviterName },
    sentAt: row.sentAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    state: row.expiresAt.getTime() < now ? "expired" : !row.sentAt ? "not_sent" : "pending",
  };
}

const linkOf = (deps: InviteDeps, workspaceId: string, invitationId: string) =>
  inviteUrl(deps.appUrl, signInviteLink(deps.secrets[0]!, workspaceId, invitationId));

/** The caller's role, read inside the transaction. */
async function callerRole(tx: Tx, workspaceId: string, userId: string): Promise<Role> {
  const [me] = await tx
    .select({ isOwner: memberships.isOwner, role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  if (!me) throw new HttpError(403, "Not a member of this organization");
  return roleOf(me);
}

/**
 * A member may act only on invitations they sent that are for the member role: an admin may have raised one to
 * admin, and its link (copied, resent) would create an admin account for whoever holds it.
 */
function checkMemberMayChange(row: InvitationRow, callerId: string, role: Role): void {
  if (role !== "member") return;
  if (row.invitedBy !== callerId) throw new HttpError(403, NOT_YOURS);
  if (roleOfInvitation(row) !== "member") throw new HttpError(403, NOT_ADMIN);
}

/** An open invitation the caller may act on: the owner and admins any, a member only per checkMemberMayChange. */
async function ownInvitation(tx: Tx, workspaceId: string, callerId: string, id: string): Promise<InvitationRow> {
  if (!UUID.test(id)) throw new HttpError(404, NO_INVITATION);
  const [row] = await tx
    .select()
    .from(memberInvitations)
    .where(and(eq(memberInvitations.id, id), isOpen()))
    .for("update");
  if (!row) throw new HttpError(404, NO_INVITATION);
  checkMemberMayChange(row, callerId, await callerRole(tx, workspaceId, callerId));
  return row;
}

/** What the email needs, gathered in the transaction that wrote the row. */
type Prepared = { row: InvitationRow; inviterName: string; workspaceName: string };

async function prepare(tx: Tx, workspaceId: string, row: InvitationRow): Promise<Prepared> {
  const [names] = await tx
    .select({ inviterName: users.name, workspaceName: workspaces.name })
    .from(workspaces)
    .innerJoin(users, eq(users.id, row.invitedBy))
    .where(eq(workspaces.id, workspaceId));
  return { row, inviterName: names?.inviterName ?? "", workspaceName: names?.workspaceName ?? "" };
}

/**
 * Sends the invitation outside any transaction. A failed send is logged with its codes only (never the address) and
 * leaves `sent_at` null, which lists the invitation as "not sent". A bounce after the mail server accepted the
 * message is not seen here.
 */
async function deliver(
  deps: InviteDeps,
  workspaceId: string,
  p: Prepared,
): Promise<{ invitation: Invitation; emailSent: boolean }> {
  const { row } = p;
  try {
    const link = linkOf(deps, workspaceId, row.id);
    const mail = memberInvite(p.workspaceName, p.inviterName, roleOfInvitation(row), link, row.expiresAt.getTime());
    await deps.mailer.send({ to: row.email, ...mail });
  } catch (err) {
    const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
    deps.log.error({ code, responseCode, invitationId: row.id }, "member invitation email failed");
    return { invitation: view(row, p.inviterName, deps.now()), emailSent: false };
  }
  const sentAt = new Date(deps.now());
  await withWorkspace(deps.db, workspaceId, (tx) =>
    tx.update(memberInvitations).set({ sentAt }).where(eq(memberInvitations.id, row.id)),
  );
  return { invitation: view({ ...row, sentAt }, p.inviterName, deps.now()), emailSent: true };
}

/**
 * Invites `email` with `role`, or, when the address already has an open invitation, updates its role and sends it
 * again (`created` false). A member may invite members only, and change only invitations they sent.
 */
export async function inviteMember(
  deps: InviteDeps,
  inviter: { id: string },
  workspaceId: string,
  email: string,
  role: InviteRole,
): Promise<{ invitation: Invitation; link: string; emailSent: boolean; created: boolean }> {
  const { db } = deps;
  const [me] = await db.select().from(users).where(eq(users.id, inviter.id));
  if (!me?.emailVerifiedAt) throw new HttpError(403, "Verify your email first.");
  const existing = await findUserByEmail(db, email);

  let created = false;
  let prepared: Prepared;
  try {
    prepared = await withWorkspace(db, workspaceId, async (tx) => {
      const myRole = await callerRole(tx, workspaceId, inviter.id);
      if (role === "admin" && myRole === "member") throw new HttpError(403, "Only admins can invite admins.");
      if (existing) {
        const rows = await tx
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, existing.id)));
        if (rows.length > 0) throw new HttpError(409, "This person is already a member.");
      }

      const now = deps.now();
      // The expiry counts from this email; "sent" is set only once the mail has gone out.
      const fields = { role, expiresAt: new Date(now + MEMBER_INVITE_TTL_MS), sentAt: null };
      const [open] = await tx
        .select()
        .from(memberInvitations)
        .where(and(eq(memberInvitations.workspaceId, workspaceId), eq(memberInvitations.email, email), isOpen()))
        .for("update");
      let rows: InvitationRow[];
      if (open) {
        // Inviting again keeps the original inviter.
        checkMemberMayChange(open, inviter.id, myRole);
        rows = await tx.update(memberInvitations).set(fields).where(eq(memberInvitations.id, open.id)).returning();
      } else {
        rows = await tx
          .insert(memberInvitations)
          .values({ workspaceId, email, invitedBy: inviter.id, createdAt: new Date(now), ...fields })
          .returning();
        created = true;
      }
      return prepare(tx, workspaceId, rows[0]!);
    });
  } catch (err) {
    // The same address invited twice at once: the other request won.
    if (isUniqueViolation(err)) throw new HttpError(409, "This person was just invited.");
    throw err;
  }
  const sent = await deliver(deps, workspaceId, prepared);
  return { ...sent, link: linkOf(deps, workspaceId, prepared.row.id), created };
}

/** Open invitations, expired ones included for 30 days after expiry, newest first. Every member may read them. */
export async function listInvitations(deps: InviteDeps, workspaceId: string): Promise<Invitation[]> {
  const now = deps.now();
  const rows = await withWorkspace(deps.db, workspaceId, (tx) =>
    tx
      .select({ row: memberInvitations, inviterName: users.name })
      .from(memberInvitations)
      .innerJoin(users, eq(users.id, memberInvitations.invitedBy))
      .where(
        and(
          eq(memberInvitations.workspaceId, workspaceId),
          isOpen(),
          gt(memberInvitations.expiresAt, new Date(now - INVITATION_KEEP_MS)),
        ),
      )
      .orderBy(desc(memberInvitations.createdAt)),
  );
  return rows.map((r) => view(r.row, r.inviterName, now));
}

/** Sends the invitation again: the link stays the same and works for another 7 days. */
export async function resendInvitation(
  deps: InviteDeps,
  caller: { id: string },
  workspaceId: string,
  id: string,
): Promise<{ invitation: Invitation; emailSent: boolean }> {
  const prepared = await withWorkspace(deps.db, workspaceId, async (tx) => {
    await ownInvitation(tx, workspaceId, caller.id, id);
    const rows = await tx
      .update(memberInvitations)
      .set({ expiresAt: new Date(deps.now() + MEMBER_INVITE_TTL_MS), sentAt: null })
      .where(eq(memberInvitations.id, id))
      .returning();
    return prepare(tx, workspaceId, rows[0]!);
  });
  return deliver(deps, workspaceId, prepared);
}

export async function invitationLink(
  deps: InviteDeps,
  caller: { id: string },
  workspaceId: string,
  id: string,
): Promise<{ link: string }> {
  const row = await withWorkspace(deps.db, workspaceId, (tx) => ownInvitation(tx, workspaceId, caller.id, id));
  if (row.expiresAt.getTime() < deps.now()) throw gone();
  return { link: linkOf(deps, workspaceId, id) };
}

export async function cancelInvitation(
  deps: InviteDeps,
  caller: { id: string },
  workspaceId: string,
  id: string,
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    await ownInvitation(tx, workspaceId, caller.id, id);
    await tx.update(memberInvitations).set({ revokedAt: new Date(deps.now()) }).where(eq(memberInvitations.id, id));
  });
}

/** For the hourly sweep: deletes invitations accepted, cancelled or expired more than 30 days ago. Returns how many. */
export async function deleteOldInvitations(tx: Tx, workspaceId: string, now: number): Promise<number> {
  const before = new Date(now - INVITATION_KEEP_MS);
  const rows = await tx
    .delete(memberInvitations)
    .where(
      and(
        eq(memberInvitations.workspaceId, workspaceId),
        or(
          lt(memberInvitations.acceptedAt, before),
          lt(memberInvitations.revokedAt, before),
          lt(memberInvitations.expiresAt, before),
        ),
      ),
    )
    .returning({ id: memberInvitations.id });
  return rows.length;
}

/** A live invitation behind a join link, and how to use it up inside the accepting transaction. */
type LiveInvite = {
  workspaceId: string;
  email: string;
  role: InviteRole;
  invitedBy: string | null;
  consume(tx: Tx): Promise<void>;
};

const gone = () => new HttpError(410, "This invitation is no longer valid.");

/**
 * Resolves a join token: first as an invitation link, then as a legacy emailed `member_invite` token (remove that
 * path after 2026-12-18, see todo.md). Unknown, expired, cancelled and accepted invitations all fail alike, with 410.
 */
async function liveInvite(deps: InviteDeps, token: string): Promise<LiveInvite> {
  const now = deps.now();
  const ref = readInviteLink(deps.secrets, token);
  if (ref) {
    const { workspaceId, invitationId } = ref;
    const live = () =>
      and(eq(memberInvitations.id, invitationId), isOpen(), gt(memberInvitations.expiresAt, new Date(now)));
    const [row] = await withWorkspace(deps.db, workspaceId, (tx) => tx.select().from(memberInvitations).where(live()));
    if (!row) throw gone();
    return {
      workspaceId,
      email: row.email,
      role: roleOfInvitation(row),
      invitedBy: row.invitedBy,
      async consume(tx) {
        // Single-use: losing a race here throws and rolls back the account creation too.
        const used = await tx.update(memberInvitations).set({ acceptedAt: new Date(now) }).where(live()).returning();
        if (used.length !== 1) throw gone();
      },
    };
  }
  const legacy = await peekEmailToken(deps.db, "member_invite", token, now).catch(() => null);
  if (!legacy?.workspaceId) throw gone();
  return {
    workspaceId: legacy.workspaceId,
    email: legacy.email,
    role: "member",
    invitedBy: legacy.invitedBy,
    async consume(tx) {
      await consumeEmailToken(tx, "member_invite", token, now).catch(() => {
        throw gone();
      });
    },
  };
}

/** What the join page shows before accepting. Public: anything but a live invitation is 410, whatever the reason. */
export async function joinPreview(
  deps: InviteDeps,
  token: string,
): Promise<{ organization: string; inviter: string; role: InviteRole; email: string }> {
  const invite = await liveInvite(deps, token);
  const [ws] = await withWorkspace(deps.db, invite.workspaceId, (tx) =>
    tx
      .select({ name: workspaces.name, status: workspaces.status })
      .from(workspaces)
      .where(eq(workspaces.id, invite.workspaceId)),
  );
  if (ws?.status !== "active") throw gone();
  const [inviter] = invite.invitedBy
    ? await deps.db.select({ name: users.name }).from(users).where(eq(users.id, invite.invitedBy))
    : [];
  return { organization: ws.name, inviter: inviter?.name ?? "", role: invite.role, email: invite.email };
}

/**
 * Accepts an invitation. `signedInUserId` is the session user, if any. A new account starts unverified (the route
 * sends the verification email); a new member gets the invited role, an existing member keeps theirs.
 * Nothing is consumed or created unless every check passes.
 */
export async function acceptInvite(
  deps: InviteDeps,
  signedInUserId: string | null,
  input: { token: string; name?: string; password?: string },
): Promise<{ userId: string; workspaceId: string; created: boolean; email: string }> {
  const { db } = deps;
  const invite = await liveInvite(deps, input.token);
  const { workspaceId } = invite;
  if (!(await isWorkspaceActive(db, workspaceId))) throw new HttpError(403, WORKSPACE_BLOCKED);

  const existing = await findUserByEmail(db, invite.email);
  let userId: string;
  let passwordHash: string | undefined;
  if (existing) {
    if (!signedInUserId) throw new HttpError(401, `Sign in as ${invite.email} to accept this invitation.`);
    if (signedInUserId !== existing.id) throw new HttpError(403, "This invitation is for another email address.");
    userId = existing.id;
  } else {
    if (!input.name || !input.password) throw new HttpError(400, "Name and password are required.");
    passwordHash = await hash(input.password);
    userId = randomUUID();
  }

  try {
    await withContext(db, { workspaceId, userId }, async (tx) => {
      await invite.consume(tx);
      // Unverified: whoever holds a copied link has not shown they read this mailbox.
      if (passwordHash) await tx.insert(users).values({ id: userId, name: input.name!, email: invite.email, passwordHash });
      const rows = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
      if (rows.length === 0) {
        await tx.insert(memberships).values({ workspaceId, userId, isOwner: false, role: invite.role });
      }
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    }
    throw err;
  }
  return { userId, workspaceId, created: !existing, email: invite.email };
}

export async function removeMember(
  deps: AuthDeps,
  caller: { id: string },
  workspaceId: string,
  targetId: string,
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    const list = await tx.select().from(memberships).where(eq(memberships.workspaceId, workspaceId)).for("update");
    const me = list.find((m) => m.userId === caller.id);
    const target = list.find((m) => m.userId === targetId);
    if (!me) throw new HttpError(403, "Not a member of this organization");
    // Anyone may leave; removing someone else takes the owner or an admin.
    if (targetId !== caller.id && roleOf(me) === "member") throw new HttpError(403, NOT_ADMIN);
    if (!target) throw new HttpError(404, NOT_FOUND);
    if (target.isOwner) throw new HttpError(403, "The owner can't be removed. Hand over ownership first.");
    await tx
      .delete(memberships)
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, targetId)));
  });
}

/** The owner or an admin makes another member (or themself, if not the owner) an admin or a member. */
export async function changeRole(
  deps: AuthDeps,
  actorId: string,
  workspaceId: string,
  userId: string,
  role: "admin" | "member",
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    const list = await tx.select().from(memberships).where(eq(memberships.workspaceId, workspaceId)).for("update");
    const me = list.find((m) => m.userId === actorId);
    const target = list.find((m) => m.userId === userId);
    if (!me) throw new HttpError(403, "Not a member of this organization");
    if (roleOf(me) === "member") throw new HttpError(403, NOT_ADMIN);
    if (!target) throw new HttpError(404, NOT_FOUND);
    if (target.isOwner) throw new HttpError(400, "The owner's role can't be changed.");
    await tx
      .update(memberships)
      .set({ role })
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
  });
}

export async function isMemberOf(deps: AuthDeps, userId: string, workspaceId: string): Promise<boolean> {
  const rows = await withUser(deps.db, userId, (tx) =>
    tx
      .select({ userId: memberships.userId })
      .from(memberships)
      .where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, workspaceId))),
  );
  return rows.length > 0;
}

export async function transferOwnership(
  deps: AuthDeps,
  caller: { id: string },
  workspaceId: string,
  targetId: string,
): Promise<void> {
  await withWorkspace(deps.db, workspaceId, async (tx) => {
    const list = await tx.select().from(memberships).where(eq(memberships.workspaceId, workspaceId)).for("update");
    if (!list.find((m) => m.userId === caller.id)?.isOwner) throw new HttpError(403, NOT_OWNER);
    if (!list.some((m) => m.userId === targetId)) throw new HttpError(404, NOT_FOUND);
    if (targetId === caller.id) return;
    const where = (id: string) => and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, id));
    // The previous owner stays on as an admin.
    await tx.update(memberships).set({ isOwner: false, role: "admin" }).where(where(caller.id));
    const promoted = await tx.update(memberships).set({ isOwner: true }).where(where(targetId)).returning();
    if (promoted.length !== 1) throw new HttpError(404, NOT_FOUND); // rolls back the demotion
  });
}

/**
 * The owner deletes the workspace, confirmed by typing its name: candidates (with their invitations, attempts and
 * decisions), projects, usage, memberships and member invitations go at once; the row stays, emptied, as `deleted`
 * for the funnel.
 */
export async function deleteWorkspace(
  db: Db,
  caller: { id: string },
  workspaceId: string,
  confirmName: string,
  now: number,
): Promise<void> {
  await withWorkspace(db, workspaceId, async (tx) => {
    const [row] = await tx
      .select({ name: workspaces.name, isOwner: memberships.isOwner })
      .from(workspaces)
      .innerJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.userId, caller.id)))
      .where(eq(workspaces.id, workspaceId))
      .for("update");
    if (!row) throw new HttpError(403, "Not a member of this organization");
    if (!row.isOwner) throw new HttpError(403, NOT_OWNER);
    if (confirmName.trim() !== row.name) throw new HttpError(400, "Type the organization name to confirm.");
    await wipeWorkspace(tx, workspaceId, now);
  });
}

/**
 * Deletes everything the workspace holds and marks it `deleted`. Runs in a transaction whose app.workspace_id is this
 * workspace (the owner's deletion, or the platform admin deleting a company's only member).
 */
export async function wipeWorkspace(tx: Tx, workspaceId: string, now: number): Promise<void> {
  await tx.delete(candidates).where(eq(candidates.workspaceId, workspaceId));
  await tx.delete(projects).where(eq(projects.workspaceId, workspaceId));
  await tx.delete(usage).where(eq(usage.workspaceId, workspaceId));
  await tx.delete(memberships).where(eq(memberships.workspaceId, workspaceId));
  // Member invitations (used or not) hold the invitees' email addresses; email_tokens holds the legacy ones.
  await tx.delete(memberInvitations).where(eq(memberInvitations.workspaceId, workspaceId));
  await tx.delete(emailTokens).where(eq(emailTokens.workspaceId, workspaceId));
  // Referral invitations it emailed hold the invitees' addresses: unanswered ones go, answered ones lose the address.
  await tx
    .delete(referrals)
    .where(and(eq(referrals.referrerWorkspaceId, workspaceId), isNull(referrals.referredWorkspaceId)));
  await tx.update(referrals).set({ email: null }).where(eq(referrals.referrerWorkspaceId, workspaceId));
  await tx
    .update(workspaces)
    .set({ status: "deleted", deletedAt: new Date(now), logo: null, privacyNotice: "" })
    .where(eq(workspaces.id, workspaceId));
}

/**
 * The owner of a blocked company deletes everything about a candidate's email address (the company stays the data
 * controller). Active companies use POST /api/candidates/erase; the answer is the same whether or not a candidate had it.
 */
export async function eraseForBlockedOwner(db: Db, callerId: string, workspaceId: string, email: string): Promise<void> {
  await withWorkspace(db, workspaceId, async (tx) => {
    const [row] = await tx
      .select({ status: workspaces.status, isOwner: memberships.isOwner })
      .from(workspaces)
      .leftJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.userId, callerId)))
      .where(eq(workspaces.id, workspaceId))
      .for("share", { of: workspaces });
    // A non-member learns nothing about whether the workspace exists.
    if (!row || row.status === "deleted" || row.isOwner === null) throw new HttpError(404, "Not found");
    if (!row.isOwner) throw new HttpError(403, NOT_OWNER);
    if (row.status !== "blocked") {
      throw new HttpError(403, "Use Candidates › Delete by email for an organization that isn't blocked.");
    }
    await eraseCandidate(tx, workspaceId, email);
  });
}
