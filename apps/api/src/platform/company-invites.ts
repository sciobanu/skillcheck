import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { isUniqueViolation } from "../auth/service.js";
import { linkCodec } from "../candidates/links.js";
import type { Db, Tx } from "../db/client.js";
import { withPlatform } from "../db/client.js";
import { companyInvitations, users } from "../db/schema.js";
import type { Mailer } from "../email/mailer.js";
import { companyInvite } from "../email/templates.js";
import { HttpError } from "../http/errors.js";

export const COMPANY_INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
/** Accepted, cancelled and expired invitations are deleted by the sweep this many months later. */
export const COMPANY_INVITE_RETENTION_MONTHS = 3;

// Its own key label: no candidate or member link ever reads as a company invitation.
const codec = linkCodec("company-invite-link-v1");
// The codec signs two ids; a company invitation has no workspace yet, so the first is always the nil id.
const NIL = "00000000-0000-0000-0000-000000000000";

const LINK_FAILED = "This invitation has expired or was already used.";
const NOT_FOUND = "Invitation not found.";
const ACCOUNT_EXISTS = "This email already has a Vettora account.";

type Row = typeof companyInvitations.$inferSelect;

export type CompanyInvitationStatus = "pending" | "not_sent" | "expired" | "joined" | "cancelled";
export type CompanyInvitation = {
  id: string;
  email: string;
  contactName: string;
  companyName: string;
  status: CompanyInvitationStatus;
  createdAt: number;
  sentAt: number | null;
  expiresAt: number;
  acceptedAt: number | null;
};

/** `linkSecrets`: linkSecrets(config); the first signs. */
export type CompanyInviteDeps = { db: Db; mailer: Mailer; appUrl: string; linkSecrets: readonly string[]; now: () => number; log: FastifyBaseLogger };

export const companyInviteUrl = (appUrl: string, token: string) => `${appUrl}/signup?invite=${token}`;
const linkOf = (deps: Pick<CompanyInviteDeps, "appUrl" | "linkSecrets">, id: string) =>
  companyInviteUrl(deps.appUrl, codec.sign(deps.linkSecrets[0]!, NIL, id));

function statusOf(r: Row, now: number): CompanyInvitationStatus {
  if (r.acceptedAt) return "joined";
  if (r.revokedAt) return "cancelled";
  if (r.expiresAt.getTime() <= now) return "expired";
  return r.sentAt ? "pending" : "not_sent";
}

const view = (r: Row, now: number): CompanyInvitation => ({
  id: r.id,
  email: r.email,
  contactName: r.contactName,
  companyName: r.companyName,
  status: statusOf(r, now),
  createdAt: r.createdAt.getTime(),
  sentAt: r.sentAt?.getTime() ?? null,
  expiresAt: r.expiresAt.getTime(),
  acceptedAt: r.acceptedAt?.getTime() ?? null,
});

const open = () => and(isNull(companyInvitations.acceptedAt), isNull(companyInvitations.revokedAt));

/**
 * Sends the email outside any transaction. A failed send is logged with its codes only (never the address) and
 * leaves `sent_at` null, which lists the invitation as "not sent".
 */
async function deliver(deps: CompanyInviteDeps, row: Row): Promise<{ invitation: CompanyInvitation; emailSent: boolean }> {
  try {
    const mail = companyInvite(row.contactName, row.companyName, row.email, linkOf(deps, row.id), row.expiresAt.getTime(), deps.appUrl);
    await deps.mailer.send({ to: row.email, ...mail });
  } catch (err) {
    const { code, responseCode } = err as { code?: unknown; responseCode?: unknown };
    deps.log.error({ code, responseCode, companyInvitationId: row.id }, "company invitation email failed");
    return { invitation: view(row, deps.now()), emailSent: false };
  }
  const sentAt = new Date(deps.now());
  await withPlatform(deps.db, (tx) => tx.update(companyInvitations).set({ sentAt }).where(eq(companyInvitations.id, row.id)));
  return { invitation: view({ ...row, sentAt }, deps.now()), emailSent: true };
}

/**
 * Invites a company, or, when the address already has an open invitation, updates its names and sends it again
 * (`created` false). An address that already has an account is refused.
 */
export async function inviteCompany(
  deps: CompanyInviteDeps,
  adminId: string,
  input: { email: string; contactName: string; companyName: string },
): Promise<{ invitation: CompanyInvitation; emailSent: boolean; created: boolean }> {
  const now = deps.now();
  let created = false;
  let row: Row;
  try {
    row = await withPlatform(deps.db, async (tx) => {
      const [existing] = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email));
      if (existing) throw new HttpError(409, ACCOUNT_EXISTS);
      const fields = {
        contactName: input.contactName,
        companyName: input.companyName,
        invitedBy: adminId,
        expiresAt: new Date(now + COMPANY_INVITE_TTL_MS),
        sentAt: null,
      };
      const [current] = await tx
        .select({ id: companyInvitations.id })
        .from(companyInvitations)
        .where(and(eq(companyInvitations.email, input.email), open()));
      if (current) {
        const [r] = await tx.update(companyInvitations).set(fields).where(eq(companyInvitations.id, current.id)).returning();
        return r!;
      }
      created = true;
      const [r] = await tx.insert(companyInvitations).values({ email: input.email, ...fields }).returning();
      return r!;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new HttpError(409, "This company was just invited.");
    throw err;
  }
  return { ...(await deliver(deps, row)), created };
}

/** Every invitation the sweep has not deleted yet, newest first. */
export async function listCompanyInvitations(tx: Tx, now: number): Promise<CompanyInvitation[]> {
  const rows = await tx.select().from(companyInvitations).orderBy(desc(companyInvitations.createdAt)).limit(500);
  return rows.map((r) => view(r, now));
}

/** Sends an open invitation again: the link stays the same and works for another 7 days. */
export async function resendCompanyInvitation(deps: CompanyInviteDeps, id: string): Promise<{ invitation: CompanyInvitation; emailSent: boolean }> {
  const row = await withPlatform(deps.db, async (tx) => {
    const [r] = await tx
      .update(companyInvitations)
      .set({ expiresAt: new Date(deps.now() + COMPANY_INVITE_TTL_MS), sentAt: null })
      .where(and(eq(companyInvitations.id, id), open()))
      .returning();
    if (!r) throw new HttpError(404, NOT_FOUND);
    return r;
  });
  return deliver(deps, row);
}

/** Cancels an open invitation: its link stops working. */
export async function cancelCompanyInvitation(tx: Tx, id: string, now: number): Promise<void> {
  const gone = await tx
    .update(companyInvitations)
    .set({ revokedAt: new Date(now) })
    .where(and(eq(companyInvitations.id, id), open()))
    .returning({ id: companyInvitations.id });
  if (gone.length === 0) throw new HttpError(404, NOT_FOUND);
}

/** Runs `fn` with only the linked invitation visible, after checking the link's MAC. */
async function withLink<T>(deps: Pick<CompanyInviteDeps, "db" | "linkSecrets">, token: string, fn: (tx: Tx, id: string) => Promise<T>): Promise<T> {
  const read = codec.read(deps.linkSecrets, token);
  if (!read || read.workspaceId !== NIL) throw new HttpError(400, LINK_FAILED);
  return deps.db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.company_invitation_id', ${read.invitationId}, true)`);
    return fn(tx, read.invitationId);
  });
}

const live = (id: string, now: number) =>
  and(eq(companyInvitations.id, id), open(), gt(companyInvitations.expiresAt, new Date(now)));

/** What the sign-up form fills in from an invitation link. */
export async function previewCompanyInvite(
  deps: Pick<CompanyInviteDeps, "db" | "linkSecrets" | "now">,
  token: string,
): Promise<{ email: string; contactName: string; companyName: string }> {
  return withLink(deps, token, async (tx, id) => {
    const [r] = await tx.select().from(companyInvitations).where(live(id, deps.now()));
    if (!r) throw new HttpError(400, LINK_FAILED);
    return { email: r.email, contactName: r.contactName, companyName: r.companyName };
  });
}

/**
 * Marks the invitation accepted by the organization just created, when the sign-up used the invited address.
 * Returns whether it did: the address is then proven by the link, so it counts as verified. Any other outcome (a
 * bad or stale link, another address) leaves the sign-up an ordinary one.
 */
export async function acceptCompanyInvite(
  deps: Pick<CompanyInviteDeps, "db" | "linkSecrets" | "now">,
  token: string,
  email: string,
  workspaceId: string,
): Promise<boolean> {
  try {
    return await withLink(deps, token, async (tx, id) => {
      const done = await tx
        .update(companyInvitations)
        .set({ acceptedAt: new Date(deps.now()), workspaceId })
        .where(and(live(id, deps.now()), eq(companyInvitations.email, email)))
        .returning({ id: companyInvitations.id });
      return done.length > 0;
    });
  } catch (err) {
    if (err instanceof HttpError) return false;
    throw err;
  }
}

/** Deletes invitations accepted, cancelled or expired more than 3 months ago. Runs in the platform context. */
export async function purgeOldCompanyInvitations(tx: Tx, now: number): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - COMPANY_INVITE_RETENTION_MONTHS);
  const gone = await tx
    .delete(companyInvitations)
    .where(
      or(
        lt(companyInvitations.acceptedAt, cutoff),
        lt(companyInvitations.revokedAt, cutoff),
        lt(companyInvitations.expiresAt, cutoff),
      ),
    )
    .returning({ id: companyInvitations.id });
  return gone.length;
}
