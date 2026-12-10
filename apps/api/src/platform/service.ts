import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import { memberships, usage, users, workspaceActivity, workspaces } from "../db/schema.js";
import { HttpError } from "../http/errors.js";
import { INVITES_PER_CANDIDATE, monthOf } from "../usage/service.js";

/** One company as the platform admin sees it: no candidate, project or answer data. */
export type PlatformCompany = {
  id: string;
  name: string;
  ownerEmail: string | null;
  createdAt: number;
  month: string;
  started: number;
  cap: number;
  invitesSent: number;
  inviteLimit: number;
  blocked: boolean;
  /** The owner deleted the company: only its name and dates are left. */
  deleted: boolean;
  /** Midnight UTC of the last day a member used the app; null before any. */
  lastActiveAt: number | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new HttpError(404, "Company not found.");

// users has no RLS; memberships, workspaces, usage and workspace_activity are opened by withPlatform.
async function companies(tx: Tx, month: string, workspaceId?: string): Promise<PlatformCompany[]> {
  const rows = await tx
    .select({
      id: workspaces.id,
      name: workspaces.name,
      ownerEmail: users.email,
      createdAt: workspaces.createdAt,
      cap: workspaces.monthlyCap,
      status: workspaces.status,
      started: usage.started,
      invitesSent: usage.invitesSent,
      // As text: the day goes out as midnight UTC, whatever the driver does with dates.
      lastActiveDay: sql<string | null>`(select max(${workspaceActivity.day})::text from ${workspaceActivity} where ${workspaceActivity.workspaceId} = ${workspaces.id})`,
    })
    .from(workspaces)
    .leftJoin(memberships, and(eq(memberships.workspaceId, workspaces.id), eq(memberships.isOwner, true)))
    .leftJoin(users, eq(users.id, memberships.userId))
    .leftJoin(usage, and(eq(usage.workspaceId, workspaces.id), eq(usage.month, month)))
    .where(workspaceId === undefined ? undefined : eq(workspaces.id, workspaceId))
    .orderBy(asc(workspaces.name), asc(workspaces.createdAt));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    ownerEmail: r.ownerEmail,
    createdAt: r.createdAt.getTime(),
    month,
    started: r.started ?? 0,
    cap: r.cap,
    invitesSent: r.invitesSent ?? 0,
    inviteLimit: r.cap * INVITES_PER_CANDIDATE,
    blocked: r.status === "blocked",
    deleted: r.status === "deleted",
    lastActiveAt: r.lastActiveDay ? Date.parse(`${r.lastActiveDay}T00:00:00Z`) : null,
  }));
}

export function listCompanies(tx: Tx, now: number): Promise<PlatformCompany[]> {
  return companies(tx, monthOf(now));
}

export async function getCompany(tx: Tx, workspaceId: string, now: number): Promise<PlatformCompany> {
  if (!UUID.test(workspaceId)) throw notFound();
  const [company] = await companies(tx, monthOf(now), workspaceId);
  if (!company) throw notFound();
  return company;
}

/** Zeroes the company's counts for the current month; with no usage row there is nothing to change. A deleted company has none to reset. */
export async function resetUsage(tx: Tx, workspaceId: string, now: number): Promise<PlatformCompany> {
  const company = await getCompany(tx, workspaceId, now);
  if (company.deleted) throw new HttpError(409, "This company is deleted.");
  await tx
    .update(usage)
    .set({ started: 0, invitesSent: 0, capNotifiedAt: null })
    .where(and(eq(usage.workspaceId, workspaceId), eq(usage.month, company.month)));
  return { ...company, started: 0, invitesSent: 0 };
}

/**
 * Blocks or unblocks a company; nothing else changes, and a deleted company stays deleted. The platform policy only
 * reads workspaces, so the write runs with this company as the transaction's workspace (its own write policy).
 */
export async function setBlocked(tx: Tx, workspaceId: string, blocked: boolean, now: number): Promise<PlatformCompany> {
  const company = await getCompany(tx, workspaceId, now);
  await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
  // The status is checked by the UPDATE itself (re-evaluated on the locked row), so a deletion that commits between
  // the read above and this write still wins.
  const changed = await tx
    .update(workspaces)
    .set({ status: blocked ? "blocked" : "active" })
    .where(and(eq(workspaces.id, workspaceId), ne(workspaces.status, "deleted")))
    .returning({ id: workspaces.id });
  if (changed.length === 0) throw new HttpError(409, "This company is deleted.");
  return { ...company, blocked };
}
