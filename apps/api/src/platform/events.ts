import { and, count, desc, eq, gte, ilike, isNull, like, lt, or, sql, type SQL } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import { withWorkspace, type Db, type Tx } from "../db/client.js";
import { attempts, invitations, platformEvents, projects, users, workspaces } from "../db/schema.js";
import { errorReport } from "../http/logging.js";

/** Every kind of event the platform log shows. The part before the dot is its type (the log's filter). */
export const EVENT_KINDS = [
  "account.signed_up",
  "account.verified",
  "account.signed_in",
  "account.password_reset",
  "account.2fa_on",
  "account.2fa_off",
  "member.invited",
  "member.joined",
  "member.removed",
  "member.left",
  /** An owner or admin made 2FA required in the company (detail "on") or stopped requiring it ("off"). */
  "member.2fa_required",
  "project.created",
  "project.assessment_uploaded",
  "project.status",
  "candidate.added",
  "candidate.invited",
  "evaluation.decided",
  "platform.blocked",
  "platform.unblocked",
  "platform.usage_reset",
  /** The person acted on is not stored (personal data); the log says "a user". */
  "platform.user_blocked",
  "platform.user_unblocked",
  "platform.user_deleted",
  "platform.user_2fa_reset",
  /** detail = the invited company's name (never the contact's address). */
  "platform.company_invited",
  /** A member emailed a referral invitation; the address is not stored. */
  "referral.invited",
  /** A company signed up through a referral; workspace = the referrer, detail = the new company's name. */
  "referral.joined",
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const EVENT_TYPES = ["account", "member", "project", "candidate", "evaluation", "referral", "platform"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export type NewEvent = {
  kind: EventKind;
  at: number;
  userId?: string | null;
  workspaceId?: string | null;
  detail?: string | null;
  /** The project the event concerns, given directly or through an invitation or attempt; its name is stored. */
  projectId?: string;
  invitationId?: string;
  attemptId?: string;
};

/** The project name for an event, read in the company's own context (the platform cannot read projects). */
async function projectNameOf(tx: Tx, e: NewEvent): Promise<string | null> {
  let projectId = e.projectId;
  if (!projectId && e.attemptId) {
    const [row] = await tx
      .select({ projectId: invitations.projectId })
      .from(attempts)
      .innerJoin(invitations, eq(invitations.id, attempts.invitationId))
      .where(eq(attempts.id, e.attemptId));
    projectId = row?.projectId;
  } else if (!projectId && e.invitationId) {
    const [row] = await tx.select({ projectId: invitations.projectId }).from(invitations).where(eq(invitations.id, e.invitationId));
    projectId = row?.projectId;
  }
  if (!projectId) return null;
  const [p] = await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId));
  return p?.name ?? null;
}

/**
 * Records an event for the platform log. Best effort: the action it describes has already happened, so a failure is
 * logged and never fails the request.
 */
export async function recordEvent(db: Db, log: FastifyBaseLogger, e: NewEvent): Promise<void> {
  try {
    const write = async (tx: Tx | Db, projectName: string | null) =>
      tx.insert(platformEvents).values({
        at: new Date(e.at),
        kind: e.kind,
        userId: e.userId ?? null,
        workspaceId: e.workspaceId ?? null,
        projectName,
        detail: e.detail ?? null,
      });
    if (e.workspaceId && (e.projectId || e.invitationId || e.attemptId)) {
      await withWorkspace(db, e.workspaceId, async (tx) => write(tx, await projectNameOf(tx, e)));
    } else {
      await write(db, null);
    }
  } catch (err) {
    log.error({ ...errorReport(err), kind: e.kind }, "failed to record a platform event");
  }
}

export type ActivityRow = {
  id: string;
  at: number;
  kind: string;
  /** null when the user is unknown or was deleted. */
  userName: string | null;
  userEmail: string | null;
  companyName: string | null;
  projectName: string | null;
  detail: string | null;
};

export type ActivityPage = { rows: ActivityRow[]; total: number; page: number; pageSize: number };

export const PAGE_SIZE = 20;

/**
 * One page of the activity log, newest first. `q` matches the person's name or email or the company's name. Runs
 * under withPlatform (users has no RLS; workspaces and platform_events are opened by it).
 */
export async function listActivity(
  tx: Tx,
  opts: { page: number; type?: EventType; q?: string },
): Promise<ActivityPage> {
  const filters: SQL[] = [];
  if (opts.type) filters.push(like(platformEvents.kind, `${opts.type}.%`));
  const q = opts.q?.trim();
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const person = and(isNull(users.deletedAt), or(ilike(users.email, pattern), ilike(users.name, pattern)));
    filters.push(or(person, ilike(workspaces.name, pattern))!);
  }
  const where = filters.length ? and(...filters) : undefined;
  const base = () =>
    tx
      .select({
        id: platformEvents.id,
        at: platformEvents.at,
        kind: platformEvents.kind,
        // A deleted person's row keeps a placeholder name and address; the log shows them as unknown.
        userName: sql<string | null>`case when ${users.deletedAt} is null then ${users.name} end`,
        userEmail: sql<string | null>`case when ${users.deletedAt} is null then ${users.email} end`,
        companyName: workspaces.name,
        projectName: platformEvents.projectName,
        detail: platformEvents.detail,
      })
      .from(platformEvents)
      .leftJoin(users, eq(users.id, platformEvents.userId))
      .leftJoin(workspaces, eq(workspaces.id, platformEvents.workspaceId));
  const [totalRow] = await tx
    .select({ total: count() })
    .from(platformEvents)
    .leftJoin(users, eq(users.id, platformEvents.userId))
    .leftJoin(workspaces, eq(workspaces.id, platformEvents.workspaceId))
    .where(where);
  const rows = await base()
    .where(where)
    .orderBy(desc(platformEvents.at), desc(platformEvents.id))
    .limit(PAGE_SIZE)
    .offset((opts.page - 1) * PAGE_SIZE);
  return {
    rows: rows.map((r) => ({ ...r, at: r.at.getTime() })),
    total: totalRow?.total ?? 0,
    page: opts.page,
    pageSize: PAGE_SIZE,
  };
}

const DAY_MS = 24 * 3600 * 1000;

export type LastWeek = {
  /** The seven UTC days, oldest first, `YYYY-MM-DD`; the last is today. */
  days: string[];
  organizations: number[];
  projects: number[];
  candidates: number[];
  /** Totals of the seven days before. */
  previous: { organizations: number; projects: number; candidates: number };
};

const SERIES = {
  organizations: "account.signed_up",
  projects: "project.created",
  candidates: "candidate.added",
} as const;

/** New organizations, projects and candidates per day over the last 7 UTC days (today included), and the 7 before. */
export async function lastWeek(tx: Tx, now: number): Promise<LastWeek> {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const from = today - 13 * DAY_MS;
  const day = sql<string>`to_char(${platformEvents.at} at time zone 'UTC', 'YYYY-MM-DD')`;
  const rows = await tx
    .select({ kind: platformEvents.kind, day, n: count() })
    .from(platformEvents)
    .where(
      and(
        gte(platformEvents.at, new Date(from)),
        lt(platformEvents.at, new Date(today + DAY_MS)),
        or(...Object.values(SERIES).map((k) => eq(platformEvents.kind, k))),
      ),
    )
    .groupBy(platformEvents.kind, day);
  const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => dayKey(today - (6 - i) * DAY_MS));
  const before = new Set(Array.from({ length: 7 }, (_, i) => dayKey(from + i * DAY_MS)));
  const out: LastWeek = {
    days,
    organizations: [],
    projects: [],
    candidates: [],
    previous: { organizations: 0, projects: 0, candidates: 0 },
  };
  for (const [key, kind] of Object.entries(SERIES) as Array<[keyof typeof SERIES, string]>) {
    const mine = rows.filter((r) => r.kind === kind);
    out[key] = days.map((d) => mine.find((r) => r.day === d)?.n ?? 0);
    out.previous[key] = mine.filter((r) => before.has(r.day)).reduce((s, r) => s + r.n, 0);
  }
  return out;
}

/** How long the platform log keeps an event. */
export const EVENT_RETENTION_MONTHS = 3;

/** Deletes events older than EVENT_RETENTION_MONTHS. Runs under withPlatform. */
export async function purgeOldEvents(tx: Tx, now: number): Promise<number> {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - EVENT_RETENTION_MONTHS);
  const gone = await tx.delete(platformEvents).where(lt(platformEvents.at, cutoff)).returning({ id: platformEvents.id });
  return gone.length;
}
