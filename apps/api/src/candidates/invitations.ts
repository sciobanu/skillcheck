import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { catchUp } from "../attempts/service.js";
import { isUniqueViolation } from "../auth/service.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { attempts, candidates, invitations, projects, users, workspaces } from "../db/schema.js";
import { candidateInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { markMilestone } from "../usage/milestones.js";
import { countInviteEmail } from "../usage/service.js";
import { logoUrl, type StoredLogo } from "../workspaces/logo.js";
import { linkUrl, signLink } from "./links.js";
import { invitationViews, selectInvitations, type InvitationView } from "./service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 3600 * 1000;

const noInvitation = () => new HttpError(404, "Invitation not found.");
const noCandidate = () => new HttpError(404, "Candidate not found.");
const noProject = () => new HttpError(404, "Project not found.");

/** The mail's content and the row to report, gathered inside the transaction that did the database work. */
type Prepared = { view: InvitationView; to: string; mail: ReturnType<typeof candidateInvite> };

/** Spec 5.1: nothing is sent to candidates before the signed-in person's own email is confirmed. */
async function requireVerifiedEmail(app: FastifyInstance, userId: string): Promise<void> {
  const [u] = await app.db.select({ verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, userId));
  if (!u?.verifiedAt) throw new HttpError(403, "Confirm your email address before inviting candidates.");
}

/**
 * Called when a suspended project is resumed, before its row changes (suspendedAt is still set): every link that was
 * still open when the project was suspended gets back the time the suspension took. Links that had already expired
 * stay expired.
 */
export async function onResume(tx: Tx, project: typeof projects.$inferSelect, now: number): Promise<void> {
  const since = project.suspendedAt;
  if (!since) return;
  await tx
    .update(invitations)
    .set({ expiresAt: sql`${invitations.expiresAt} + make_interval(secs => ${(now - since.getTime()) / 1000})` })
    .where(and(eq(invitations.projectId, project.id), gt(invitations.expiresAt, since)));
}

/** Only an active project with its assessment takes new invitations, resends and retakes. */
function requireActiveProject(p: { status: string; assessment: unknown }): void {
  switch (p.status) {
    case "active":
      if (!p.assessment) throw new HttpError(409, "Upload the assessment first.");
      return;
    case "suspended":
      throw new HttpError(409, "This project is suspended. Resume it to invite candidates.");
    case "archived":
      throw new HttpError(409, "This project is archived. Reactivate it to invite candidates.");
    case "deleted":
      throw noProject();
    default:
      throw new HttpError(409, "Activate the project to invite candidates.");
  }
}

/** The workspace's name and logo path, as the invitation email shows them. */
async function workspaceBrand(tx: Tx, workspaceId: string): Promise<{ workspace: string; logoPath: string | null }> {
  const [w] = await tx
    .select({ name: workspaces.name, logo: workspaces.logo })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return { workspace: w?.name ?? "", logoPath: logoUrl(workspaceId, (w?.logo ?? null) as StoredLogo | null) };
}

async function viewOf(tx: Tx, invitationId: string, now: number): Promise<InvitationView> {
  const [row] = await selectInvitations(tx).where(eq(invitations.id, invitationId));
  return (await invitationViews(tx, [row!], now))[0]!;
}

/** Sends the mail outside any transaction; a failure is logged and leaves the invitation "not sent". */
async function deliver(
  app: FastifyInstance,
  workspaceId: string,
  p: Prepared,
): Promise<InvitationView> {
  try {
    await app.mailer.send({ to: p.to, ...p.mail });
  } catch (err) {
    // Neither the address nor the link goes into the log: the error object can carry the recipient, so only codes are logged.
    const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
    app.log.error({ code, responseCode, invitationId: p.view.id }, "invitation email failed");
    return p.view;
  }
  const sentAt = app.now();
  return withWorkspace(app.db, workspaceId, async (tx) => {
    await tx.update(invitations).set({ sentAt: new Date(sentAt) }).where(eq(invitations.id, p.view.id));
    await markMilestone(tx, workspaceId, "first_invite", sentAt);
    return viewOf(tx, p.view.id, app.now());
  });
}

function prepare(
  app: FastifyInstance,
  workspaceId: string,
  names: { workspace: string; logoPath: string | null; candidate: string; email: string; project: string },
  view: InvitationView,
  linkVersion: number,
): Prepared {
  const link = linkUrl(app.config.appUrl, signLink(app.config.sessionSecret, workspaceId, view.id, linkVersion));
  return {
    view,
    to: names.email,
    mail: candidateInvite(
      names.workspace,
      names.candidate,
      names.project,
      link,
      view.expiresAt,
      names.logoPath ? app.config.appUrl + names.logoPath : null,
    ),
  };
}

export async function invite(
  app: FastifyInstance,
  userId: string,
  workspaceId: string,
  candidateId: string,
  projectId: string,
): Promise<InvitationView> {
  await requireVerifiedEmail(app, userId);
  const prepared = await withWorkspace(app.db, workspaceId, async (tx) => {
    // Foreign keys bypass row-level security, so both rows must be visible here before linking them.
    if (!UUID.test(candidateId)) throw noCandidate();
    const [candidate] = await tx.select().from(candidates).where(eq(candidates.id, candidateId));
    if (!candidate) throw noCandidate();
    if (!UUID.test(projectId)) throw noProject();
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId));
    if (!project) throw noProject();
    requireActiveProject(project);

    const now = app.now();
    let id: string;
    try {
      const [row] = await tx
        .insert(invitations)
        .values({
          workspaceId,
          projectId,
          candidateId,
          expiresAt: new Date(now + project.linkDays * DAY_MS),
          createdAt: new Date(now),
        })
        .returning({ id: invitations.id });
      id = row!.id;
    } catch (err) {
      if (isUniqueViolation(err)) throw new HttpError(409, "This candidate is already invited to this project.");
      throw err;
    }
    await countInviteEmail(tx, workspaceId, now);
    return prepare(
      app,
      workspaceId,
      {
        ...(await workspaceBrand(tx, workspaceId)),
        candidate: candidate.name,
        email: candidate.email,
        project: project.name,
      },
      await viewOf(tx, id, now),
      0,
    );
  });
  return deliver(app, workspaceId, prepared);
}

export async function resend(
  app: FastifyInstance,
  userId: string,
  workspaceId: string,
  invitationId: string,
): Promise<InvitationView> {
  await requireVerifiedEmail(app, userId);
  const prepared = await withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    const [row] = await tx
      .select({ candidate: candidates, project: projects, linkVersion: invitations.linkVersion })
      .from(invitations)
      .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
      .innerJoin(projects, eq(projects.id, invitations.projectId))
      .where(eq(invitations.id, invitationId))
      .for("update", { of: invitations });
    if (!row) throw noInvitation();
    requireActiveProject(row.project);

    const now = app.now();
    // A new link, so a leaked or forwarded one stops working; but not while the candidate is in the assessment.
    const [running] = await tx
      .select({ id: attempts.id })
      .from(attempts)
      .where(and(eq(attempts.invitationId, invitationId), eq(attempts.status, "in_progress")))
      .limit(1);
    const linkVersion = running ? row.linkVersion : row.linkVersion + 1;
    // The new expiry counts from this email; "sent" is set again only once the mail has gone out.
    await tx
      .update(invitations)
      .set({ expiresAt: new Date(now + row.project.linkDays * DAY_MS), sentAt: null, linkVersion })
      .where(eq(invitations.id, invitationId));
    await countInviteEmail(tx, workspaceId, now);
    return prepare(
      app,
      workspaceId,
      {
        ...(await workspaceBrand(tx, workspaceId)),
        candidate: row.candidate.name,
        email: row.candidate.email,
        project: row.project.name,
      },
      await viewOf(tx, invitationId, now),
      linkVersion,
    );
  });
  return deliver(app, workspaceId, prepared);
}

export async function copyLink(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<{ url: string }> {
  const linkVersion = await withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    const [row] = await tx
      .select({ id: invitations.id, linkVersion: invitations.linkVersion })
      .from(invitations)
      .innerJoin(projects, eq(projects.id, invitations.projectId))
      .where(and(eq(invitations.id, invitationId), ne(projects.status, "deleted")));
    if (!row) throw noInvitation();
    return row.linkVersion;
  });
  return { url: linkUrl(app.config.appUrl, signLink(app.config.sessionSecret, workspaceId, invitationId, linkVersion)) };
}

export async function cancel(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<void> {
  await withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    // An invitation of a deleted project is hidden with it; the sweep erases both.
    const rows = await tx
      .delete(invitations)
      .where(
        and(
          eq(invitations.id, invitationId),
          sql`EXISTS (SELECT 1 FROM ${projects} WHERE ${projects.id} = ${invitations.projectId} AND ${projects.status} <> 'deleted')`,
        ),
      )
      .returning({ id: invitations.id });
    if (rows.length === 0) throw noInvitation();
  });
}

/** Gives the candidate one more attempt: the link works again and its expiry restarts. */
export async function allowRetake(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<InvitationView> {
  return withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    const [row] = await tx
      .select({ invitation: invitations, project: projects })
      .from(invitations)
      .innerJoin(projects, eq(projects.id, invitations.projectId))
      .where(eq(invitations.id, invitationId))
      .for("update", { of: invitations });
    if (!row) throw noInvitation();
    requireActiveProject(row.project);

    const now = app.now();
    const all = await tx
      .select()
      .from(attempts)
      .where(eq(attempts.invitationId, invitationId))
      .orderBy(desc(attempts.createdAt))
      .for("update");
    const latest = all[0] && (await catchUp(tx, all[0], now));
    if (!latest || latest.status !== "submitted") throw new HttpError(409, "There is nothing to retake yet.");
    if (all.length < row.invitation.attemptsAllowed) throw new HttpError(409, "A retake is already allowed.");

    await tx
      .update(invitations)
      .set({ attemptsAllowed: row.invitation.attemptsAllowed + 1, expiresAt: new Date(now + row.project.linkDays * DAY_MS) })
      .where(eq(invitations.id, invitationId));
    return viewOf(tx, invitationId, now);
  });
}
