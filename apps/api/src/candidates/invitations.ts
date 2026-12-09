import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { isUniqueViolation } from "../auth/service.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { candidates, invitations, projects, users, workspaces } from "../db/schema.js";
import { candidateInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { countInviteEmail, getUsage } from "../usage/service.js";
import { linkUrl, readLink, signLink } from "./links.js";
import { selectInvitations, toInvitationView, type InvitationView } from "./service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 3600 * 1000;

const noInvitation = () => new HttpError(404, "Invitation not found.");
const noCandidate = () => new HttpError(404, "Candidate not found.");
const noProject = () => new HttpError(404, "Project not found.");

/** The mail's content and the row to report, gathered inside the transaction that did the database work. */
type Prepared = { view: InvitationView; to: string; mail: ReturnType<typeof candidateInvite> };

/** Spec 5.1: nothing is sent to candidates before the signed-in person's own email is confirmed. */
export async function requireVerifiedEmail(app: FastifyInstance, userId: string): Promise<void> {
  const [u] = await app.db.select({ verifiedAt: users.emailVerifiedAt }).from(users).where(eq(users.id, userId));
  if (!u?.verifiedAt) throw new HttpError(403, "Confirm your email address before inviting candidates.");
}

function requireOpenProject(p: { archived: boolean; assessment: unknown }): void {
  if (p.archived) throw new HttpError(409, "This project is archived. Restore it to invite candidates.");
  if (!p.assessment) throw new HttpError(409, "Upload the assessment first.");
}

async function workspaceName(tx: Tx, workspaceId: string): Promise<string> {
  const [w] = await tx.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId));
  return w?.name ?? "";
}

async function viewOf(tx: Tx, invitationId: string, now: number): Promise<InvitationView> {
  const [row] = await selectInvitations(tx).where(eq(invitations.id, invitationId));
  return toInvitationView(row!, now);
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
    return viewOf(tx, p.view.id, app.now());
  });
}

function prepare(
  app: FastifyInstance,
  workspaceId: string,
  names: { workspace: string; candidate: string; email: string; project: string },
  view: InvitationView,
): Prepared {
  const link = linkUrl(app.config.appUrl, signLink(app.config.sessionSecret, workspaceId, view.id));
  return {
    view,
    to: names.email,
    mail: candidateInvite(names.workspace, names.candidate, names.project, link, view.expiresAt),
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
    requireOpenProject(project);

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
        workspace: await workspaceName(tx, workspaceId),
        candidate: candidate.name,
        email: candidate.email,
        project: project.name,
      },
      await viewOf(tx, id, now),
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
      .select({ candidate: candidates, project: projects })
      .from(invitations)
      .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
      .innerJoin(projects, eq(projects.id, invitations.projectId))
      .where(eq(invitations.id, invitationId));
    if (!row) throw noInvitation();
    requireOpenProject(row.project);

    const now = app.now();
    // The new expiry counts from this email; "sent" is set again only once the mail has gone out.
    await tx
      .update(invitations)
      .set({ expiresAt: new Date(now + row.project.linkDays * DAY_MS), sentAt: null })
      .where(eq(invitations.id, invitationId));
    await countInviteEmail(tx, workspaceId, now);
    return prepare(
      app,
      workspaceId,
      {
        workspace: await workspaceName(tx, workspaceId),
        candidate: row.candidate.name,
        email: row.candidate.email,
        project: row.project.name,
      },
      await viewOf(tx, invitationId, now),
    );
  });
  return deliver(app, workspaceId, prepared);
}

export async function copyLink(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<{ url: string }> {
  await withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    const [row] = await tx.select({ id: invitations.id }).from(invitations).where(eq(invitations.id, invitationId));
    if (!row) throw noInvitation();
  });
  return { url: linkUrl(app.config.appUrl, signLink(app.config.sessionSecret, workspaceId, invitationId)) };
}

export async function cancel(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<void> {
  await withWorkspace(app.db, workspaceId, async (tx) => {
    if (!UUID.test(invitationId)) throw noInvitation();
    const rows = await tx.delete(invitations).where(eq(invitations.id, invitationId)).returning({ id: invitations.id });
    if (rows.length === 0) throw noInvitation();
  });
}

export type LinkPage = {
  workspaceName: string;
  projectName: string;
  candidateName: string;
  state: "available" | "expired" | "closed" | "unavailable";
};

/** The public link page: verify the MAC first, then read only inside the workspace the token names. */
export async function linkPage(app: FastifyInstance, token: string): Promise<LinkPage> {
  const link = readLink(app.config.sessionSecret, token);
  const invalid = () =>
    new HttpError(404, "This link isn't valid. Check that you copied all of it, or ask the hiring team for a new one.");
  if (!link) throw invalid();
  const now = app.now();
  const page = await withWorkspace(app.db, link.workspaceId, async (tx) => {
    const [row] = await tx
      .select({
        candidateName: candidates.name,
        projectName: projects.name,
        archived: projects.archived,
        assessment: projects.assessment,
        expiresAt: invitations.expiresAt,
      })
      .from(invitations)
      .innerJoin(candidates, eq(candidates.id, invitations.candidateId))
      .innerJoin(projects, eq(projects.id, invitations.projectId))
      .where(eq(invitations.id, link.invitationId));
    if (!row) return null;
    const name = await workspaceName(tx, link.workspaceId);
    const state =
      row.archived || !row.assessment
        ? "closed"
        : row.expiresAt.getTime() <= now
          ? "expired"
          : (await getUsage(tx, link.workspaceId, now)).reached
            ? "unavailable"
            : "available";
    return { workspaceName: name, projectName: row.projectName, candidateName: row.candidateName, state } as const;
  });
  if (!page) throw invalid();
  return page;
}
