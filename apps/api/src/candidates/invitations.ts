import { and, desc, eq, gt, ne, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { catchUp } from "../attempts/service.js";
import { isUniqueViolation } from "../auth/service.js";
import { withWorkspace, type Tx } from "../db/client.js";
import { attempts, candidates, invitations, memberships, projects, users, workspaces } from "../db/schema.js";
import { senderAddress } from "../email/graph-mailer.js";
import { invitationIcs } from "../email/ics.js";
import type { Mail } from "../email/mailer.js";
import { candidateInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";
import { markMilestone } from "../usage/milestones.js";
import { countInviteEmail } from "../usage/service.js";
import { logoUrl, type StoredLogo } from "../workspaces/logo.js";
import { linkUrl, signLink } from "./links.js";
import { invitationViews, selectInvitations, type InvitationView } from "./service.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY_MS = 24 * 3600 * 1000;
/** A set start must leave the candidate this long after the invitation goes out. */
export const MIN_LEAD_MS = 5 * 60 * 1000;
/** The furthest a link's expiry can be set. */
const MAX_EXPIRY_MS = 365 * DAY_MS;

/**
 * When the candidate may begin: at once, at a set time, or when a member presses Start. A set time can come with a
 * calendar invite in the email; the choice is not stored, so a resend has none.
 */
export type StartChoice = { mode: "now" } | { mode: "at"; at: number; calendarInvite?: boolean } | { mode: "manual" };
export type InviteOptions = { start?: StartChoice; expiresAt?: number; coordinatorId?: string | null };

const noInvitation = () => new HttpError(404, "Invitation not found.");
const noCandidate = () => new HttpError(404, "Candidate not found.");
const noProject = () => new HttpError(404, "Project not found.");

/** The mail's content and the row to report, gathered inside the transaction that did the database work. */
type Prepared = { view: InvitationView; to: string; mail: ReturnType<typeof candidateInvite> & Pick<Mail, "calendar"> };
/** The calendar event's length. */
const EVENT_MINUTES = 60;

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

/** The columns a start choice sets, checked against `now`. */
function openingOf(start: StartChoice, now: number): { opensAt: Date | null; manualStart: boolean } {
  if (start.mode === "now") return { opensAt: null, manualStart: false };
  if (start.mode === "manual") return { opensAt: null, manualStart: true };
  if (!Number.isFinite(start.at) || start.at < now + MIN_LEAD_MS) {
    throw new HttpError(400, "Pick a start time at least 5 minutes from now.");
  }
  return { opensAt: new Date(start.at), manualStart: false };
}

/** The link's expiry: the one asked for, or `linkDays` after the opening (after now for a manual start). */
function expiryOf(asked: number | undefined, opensAt: Date | null, linkDays: number, now: number): Date {
  const from = Math.max(now, opensAt?.getTime() ?? now);
  if (asked === undefined) return new Date(from + linkDays * DAY_MS);
  if (!Number.isFinite(asked) || asked <= from) throw new HttpError(400, "The link can't expire before the assessment opens.");
  if (asked > now + MAX_EXPIRY_MS) throw new HttpError(400, "The link can expire at most a year from now.");
  return new Date(asked);
}

/** A coordinator must be a member of this workspace. */
async function checkCoordinator(tx: Tx, workspaceId: string, id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  if (!UUID.test(id)) throw new HttpError(400, "Pick a coordinator from your organization.");
  const [m] = await tx
    .select({ userId: memberships.userId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, id)));
  if (!m) throw new HttpError(400, "Pick a coordinator from your organization.");
  return id;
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
  calendarInvite = false,
): Prepared {
  const link = linkUrl(app.config.appUrl, signLink(app.config.keySecret, workspaceId, view.id, linkVersion));
  const calendar =
    calendarInvite && view.opensAt !== null
      ? {
          ics: invitationIcs({
            uid: `invitation-${view.id}@${new URL(app.config.appUrl).hostname}`,
            start: view.opensAt,
            minutes: EVENT_MINUTES,
            summary: names.project,
            description: `${names.workspace} assessment on Vettora. Open your personal link from the invitation email.`,
            organizer: senderAddress(app.config.mailFrom),
            attendee: names.email,
            now: app.now(),
          }),
        }
      : undefined;
  return {
    view,
    to: names.email,
    mail: {
      ...candidateInvite(
        names.workspace,
        names.candidate,
        names.project,
        link,
        view.expiresAt,
        names.logoPath ? app.config.appUrl + names.logoPath : null,
        view.state === "waiting" ? null : view.opensAt ?? undefined,
        app.now(),
      ),
      ...(calendar === undefined ? {} : { calendar }),
    },
  };
}

export async function invite(
  app: FastifyInstance,
  userId: string,
  workspaceId: string,
  candidateId: string,
  projectId: string,
  options: InviteOptions = {},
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
    const opening = openingOf(options.start ?? { mode: "now" }, now);
    const expiresAt = expiryOf(options.expiresAt, opening.opensAt, project.linkDays, now);
    const coordinatorId = await checkCoordinator(tx, workspaceId, options.coordinatorId);
    let id: string;
    try {
      const [row] = await tx
        .insert(invitations)
        .values({
          workspaceId,
          projectId,
          candidateId,
          expiresAt,
          ...opening,
          coordinatorId,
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
      options.start?.mode === "at" && options.start.calendarInvite === true,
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
      .select({
        candidate: candidates,
        project: projects,
        linkVersion: invitations.linkVersion,
        opensAt: invitations.opensAt,
        expiresAt: invitations.expiresAt,
      })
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
    // The new expiry counts from this email, or from the opening if that is later, and never shortens one set by
    // hand; "sent" is set again only once the mail has gone out.
    const from = Math.max(now, row.opensAt?.getTime() ?? now);
    const expiresAt = new Date(Math.max(row.expiresAt.getTime(), from + row.project.linkDays * DAY_MS));
    await tx
      .update(invitations)
      .set({ expiresAt, sentAt: null, linkVersion })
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
  return { url: linkUrl(app.config.appUrl, signLink(app.config.keySecret, workspaceId, invitationId, linkVersion)) };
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

/** Locks an invitation that hasn't opened yet (no attempt, opening unset or still ahead) with its project. */
async function lockUnopened(tx: Tx, invitationId: string, now: number) {
  if (!UUID.test(invitationId)) throw noInvitation();
  const [row] = await tx
    .select({ invitation: invitations, project: projects })
    .from(invitations)
    .innerJoin(projects, eq(projects.id, invitations.projectId))
    .where(and(eq(invitations.id, invitationId), ne(projects.status, "deleted")))
    .for("update", { of: invitations });
  if (!row) throw noInvitation();
  const { opensAt, manualStart } = row.invitation;
  const waiting = manualStart && opensAt === null;
  if (!waiting && !(opensAt && opensAt.getTime() > now)) throw new HttpError(409, "This assessment has already started.");
  return row;
}

/**
 * Start now: the candidate can begin from this moment. The expiry stays as set, unless it has passed; then it moves
 * to the project's usual number of days from now.
 */
export async function startNow(app: FastifyInstance, workspaceId: string, invitationId: string): Promise<InvitationView> {
  return withWorkspace(app.db, workspaceId, async (tx) => {
    const now = app.now();
    const row = await lockUnopened(tx, invitationId, now);
    requireActiveProject(row.project);
    const expiresAt =
      row.invitation.expiresAt.getTime() > now ? row.invitation.expiresAt : new Date(now + row.project.linkDays * DAY_MS);
    await tx.update(invitations).set({ opensAt: new Date(now), expiresAt }).where(eq(invitations.id, invitationId));
    return viewOf(tx, invitationId, now);
  });
}

/** Changes when an invitation that hasn't opened yet opens. No email goes out; Resend sends one. */
export async function changeStart(
  app: FastifyInstance,
  workspaceId: string,
  invitationId: string,
  start: StartChoice,
): Promise<InvitationView> {
  return withWorkspace(app.db, workspaceId, async (tx) => {
    const now = app.now();
    const row = await lockUnopened(tx, invitationId, now);
    if (start.mode === "now") requireActiveProject(row.project);
    const opening = openingOf(start, now);
    // Opening at once is a start pressed now; it is recorded like one.
    if (start.mode === "now") opening.opensAt = new Date(now);
    // An expiry that would now come before the opening moves to the usual number of days after it.
    const from = Math.max(now, opening.opensAt?.getTime() ?? now);
    const expiresAt =
      row.invitation.expiresAt.getTime() > from ? row.invitation.expiresAt : new Date(from + row.project.linkDays * DAY_MS);
    await tx.update(invitations).set({ ...opening, expiresAt }).where(eq(invitations.id, invitationId));
    return viewOf(tx, invitationId, now);
  });
}
