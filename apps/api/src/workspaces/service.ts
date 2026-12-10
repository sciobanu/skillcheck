import { randomUUID } from "node:crypto";
import { hash } from "@node-rs/argon2";
import { and, asc, eq } from "drizzle-orm";
import { findUserByEmail, isUniqueViolation, type AuthDeps } from "../auth/service.js";
import { consumeEmailToken, createEmailToken, MEMBER_INVITE_TTL_MS, peekEmailToken } from "../auth/tokens.js";
import { withContext, withUser, withWorkspace, type Db } from "../db/client.js";
import { candidates, emailTokens, memberships, projects, usage, users, workspaces } from "../db/schema.js";
import { eraseCandidate } from "../candidates/service.js";
import { memberInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { isWorkspaceActive, NOT_ADMIN, roleOf, WORKSPACE_BLOCKED, type Role } from "../http/session.js";

const NOT_OWNER = "Only the owner can do this.";
const NOT_FOUND = "Member not found.";

export type Member = { userId: string; name: string; email: string; isOwner: boolean; role: Role; joinedAt: string };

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
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId))
      .orderBy(asc(memberships.createdAt)),
  );
  return rows.map((m) => ({ ...m, role: roleOf(m), joinedAt: m.joinedAt.toISOString() }));
}

export async function inviteMember(
  deps: AuthDeps,
  inviter: { id: string; name: string },
  workspaceId: string,
  email: string,
): Promise<void> {
  const { db } = deps;
  const [me] = await db.select().from(users).where(eq(users.id, inviter.id));
  if (!me?.emailVerifiedAt) throw new HttpError(403, "Verify your email first.");

  const existing = await findUserByEmail(db, email);
  if (existing) {
    const rows = await withWorkspace(db, workspaceId, (tx) =>
      tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, existing.id))),
    );
    if (rows.length > 0) throw new HttpError(409, "This person is already a member.");
  }

  const [ws] = await withWorkspace(db, workspaceId, (tx) =>
    tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)),
  );
  if (!ws) throw new HttpError(403, "Not a member of this organization");

  const token = await createEmailToken(
    db,
    "member_invite",
    { email, workspaceId, invitedBy: inviter.id },
    MEMBER_INVITE_TTL_MS,
    deps.now(),
  );
  const link = `${deps.appUrl}/join?token=${encodeURIComponent(token)}`;
  await deps.mailer.send({ to: email, ...memberInvite(ws.name, inviter.name, link) });
}

/**
 * Accepts an invitation. `signedInUserId` is the session user, if any.
 * Nothing is consumed or created unless every check passes.
 */
export async function acceptInvite(
  deps: AuthDeps,
  signedInUserId: string | null,
  input: { token: string; name?: string; password?: string },
): Promise<{ userId: string; workspaceId: string; created: boolean }> {
  const { db } = deps;
  const invite = await peekEmailToken(db, "member_invite", input.token, deps.now());
  const workspaceId = invite.workspaceId;
  if (!workspaceId) throw new HttpError(400, "This link has expired or was already used.");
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
      // Single-use: losing a race here throws and rolls back the user creation too.
      await consumeEmailToken(tx, "member_invite", input.token, deps.now());
      if (passwordHash) {
        await tx.insert(users).values({
          id: userId,
          name: input.name!,
          email: invite.email,
          passwordHash,
          emailVerifiedAt: new Date(deps.now()),
        });
      }
      const rows = await tx
        .select({ userId: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)));
      if (rows.length === 0) await tx.insert(memberships).values({ workspaceId, userId, isOwner: false });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    }
    throw err;
  }
  return { userId, workspaceId, created: !existing };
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
    await tx.delete(candidates).where(eq(candidates.workspaceId, workspaceId));
    await tx.delete(projects).where(eq(projects.workspaceId, workspaceId));
    await tx.delete(usage).where(eq(usage.workspaceId, workspaceId));
    await tx.delete(memberships).where(eq(memberships.workspaceId, workspaceId));
    // Member invitations (used or not) hold the invitees' email addresses.
    await tx.delete(emailTokens).where(eq(emailTokens.workspaceId, workspaceId));
    await tx
      .update(workspaces)
      .set({ status: "deleted", deletedAt: new Date(now), logo: null, privacyNotice: "" })
      .where(eq(workspaces.id, workspaceId));
  });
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
