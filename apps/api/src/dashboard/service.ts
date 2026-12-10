import { sql } from "drizzle-orm";
import type { Tx } from "../db/client.js";
import { getUsage, type Usage } from "../usage/service.js";

export type WaitingItem = {
  attemptId: string;
  candidateName: string;
  projectName: string;
  /** Score as a whole percentage. */
  percent: number;
  submittedAt: number;
};

export type ProjectCard = {
  id: string;
  name: string;
  status: "active" | "ready";
  /** When it entered its current state. */
  since: number;
  invited: number;
  started: number;
  submitted: number;
};

export type DecisionItem = {
  attemptId: string;
  by: string;
  candidateName: string;
  projectName: string;
  decision: "advance" | "hold" | "reject";
  at: number;
};

export type Dashboard = {
  usage: Usage;
  projects: { active: number; ready: number; draft: number; activatedThisMonth: number };
  inProgress: { count: number; startedToday: number };
  submittedToday: number;
  waiting: { count: number; oldestAt: number | null; items: WaitingItem[] };
  /** Average score (whole percent) of the attempts submitted in the month; null without any. */
  score: { thisMonth: number | null; lastMonth: number | null };
  /** Submissions per UTC day, the last 7 days ending today. */
  week: { days: string[]; submitted: number[] };
  /** Of the invitations emailed this month: how many started, submitted and got a decision. */
  funnel: { invited: number; started: number; submitted: number; decided: number };
  activeProjects: ProjectCard[];
  decisions: DecisionItem[];
};

const DAY_MS = 24 * 60 * 60 * 1000;
const dayOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthStartOf = (t: number, back = 0) => {
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - back, 1);
};

// An attempt's submission time (epoch ms), from its clock.
const SUBMITTED_AT = sql.raw(`(a.clock->>'submittedAt')::bigint`);
const PERCENT = sql.raw(`round(100.0 * (a.score->>'total')::numeric / nullif((a.score->>'max')::numeric, 0))`);

/** Everything on the home page, for the current company (RLS scopes every table to it). */
export async function getDashboard(tx: Tx, workspaceId: string, now: number): Promise<Dashboard> {
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  const weekStart = today - 6 * DAY_MS;
  const month = monthStartOf(now);
  const lastMonth = monthStartOf(now, 1);

  const usage = await getUsage(tx, workspaceId, now);

  const [p] = await tx.execute<{ active: number; ready: number; draft: number; activated: number }>(sql`
    select count(*) filter (where status = 'active')::int as active,
           count(*) filter (where status = 'ready')::int as ready,
           count(*) filter (where status = 'draft')::int as draft,
           count(*) filter (where status = 'active' and status_changed_at >= ${new Date(month).toISOString()})::int as activated
    from projects where workspace_id = ${workspaceId}`);

  const [a] = await tx.execute<{ in_progress: number; started_today: number; submitted_today: number }>(sql`
    select count(*) filter (where a.status = 'in_progress')::int as in_progress,
           count(*) filter (where a.created_at >= ${new Date(today).toISOString()})::int as started_today,
           count(*) filter (where a.status = 'submitted' and ${SUBMITTED_AT} >= ${today})::int as submitted_today
    from attempts a join invitations i on i.id = a.invitation_id join projects p on p.id = i.project_id
    where a.workspace_id = ${workspaceId} and p.status <> 'deleted'`);

  const waitingFrom = sql`
    from attempts a
    join invitations i on i.id = a.invitation_id
    join projects p on p.id = i.project_id
    join candidates c on c.id = i.candidate_id
    left join reviews r on r.attempt_id = a.id
    where a.workspace_id = ${workspaceId} and a.status = 'submitted' and r.attempt_id is null and p.status <> 'deleted'`;
  const [w] = await tx.execute<{ n: number; oldest: string | null }>(
    sql`select count(*)::int as n, min(${SUBMITTED_AT})::text as oldest ${waitingFrom}`,
  );
  const waitingRows = await tx.execute<{ id: string; candidate: string; project: string; percent: string | null; at: string }>(sql`
    select a.id, c.name as candidate, p.name as project, ${PERCENT}::text as percent, ${SUBMITTED_AT}::text as at
    ${waitingFrom} order by ${SUBMITTED_AT} desc limit 5`);

  const [s] = await tx.execute<{ this_month: string | null; last_month: string | null }>(sql`
    select round(avg(${PERCENT}) filter (where ${SUBMITTED_AT} >= ${month}))::text as this_month,
           round(avg(${PERCENT}) filter (where ${SUBMITTED_AT} >= ${lastMonth} and ${SUBMITTED_AT} < ${month}))::text as last_month
    from attempts a where a.workspace_id = ${workspaceId} and a.status = 'submitted' and ${SUBMITTED_AT} >= ${lastMonth}`);

  const perDay = await tx.execute<{ day: string; n: number }>(sql`
    select to_char(to_timestamp(${SUBMITTED_AT} / 1000.0) at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int as n
    from attempts a where a.workspace_id = ${workspaceId} and a.status = 'submitted' and ${SUBMITTED_AT} >= ${weekStart}
    group by 1`);
  const days = Array.from({ length: 7 }, (_, k) => dayOf(weekStart + k * DAY_MS));
  const byDay = new Map(perDay.map((r) => [r.day, r.n]));

  const [f] = await tx.execute<{ invited: number; started: number; submitted: number; decided: number }>(sql`
    select count(*)::int as invited,
           count(*) filter (where exists (select 1 from attempts a where a.invitation_id = i.id))::int as started,
           count(*) filter (where exists (select 1 from attempts a where a.invitation_id = i.id and a.status = 'submitted'))::int as submitted,
           count(*) filter (where exists (
             select 1 from attempts a join reviews r on r.attempt_id = a.id where a.invitation_id = i.id))::int as decided
    from invitations i join projects p on p.id = i.project_id
    where i.workspace_id = ${workspaceId} and i.sent_at >= ${new Date(month).toISOString()} and p.status <> 'deleted'`);

  const cards = await tx.execute<{
    id: string;
    name: string;
    status: "active" | "ready";
    since: string;
    invited: number;
    started: number;
    submitted: number;
  }>(sql`
    select p.id, p.name, p.status, (extract(epoch from p.status_changed_at) * 1000)::bigint::text as since,
      (select count(*) from invitations i where i.project_id = p.id and i.sent_at is not null)::int as invited,
      (select count(distinct a.invitation_id) from attempts a join invitations i on i.id = a.invitation_id
        where i.project_id = p.id)::int as started,
      (select count(*) from attempts a join invitations i on i.id = a.invitation_id
        where i.project_id = p.id and a.status = 'submitted')::int as submitted
    from projects p
    where p.workspace_id = ${workspaceId} and p.status in ('active', 'ready')
    order by (p.status = 'active') desc, p.status_changed_at desc
    limit 4`);

  const decided = await tx.execute<{
    id: string;
    by: string;
    candidate: string;
    project: string;
    decision: DecisionItem["decision"];
    at: string;
  }>(sql`
    select a.id, u.name as by, c.name as candidate, p.name as project, r.decision,
           (extract(epoch from r.decided_at) * 1000)::bigint::text as at
    from reviews r
    join attempts a on a.id = r.attempt_id
    join invitations i on i.id = a.invitation_id
    join candidates c on c.id = i.candidate_id
    join projects p on p.id = i.project_id
    join users u on u.id = r.decided_by
    where r.workspace_id = ${workspaceId} and p.status <> 'deleted'
    order by r.decided_at desc limit 5`);

  const num = (v: string | null | undefined) => (v == null ? null : Number(v));
  return {
    usage,
    projects: { active: p!.active, ready: p!.ready, draft: p!.draft, activatedThisMonth: p!.activated },
    inProgress: { count: a!.in_progress, startedToday: a!.started_today },
    submittedToday: a!.submitted_today,
    waiting: {
      count: w!.n,
      oldestAt: num(w!.oldest),
      items: waitingRows.map((r) => ({
        attemptId: r.id,
        candidateName: r.candidate,
        projectName: r.project,
        percent: num(r.percent) ?? 0,
        submittedAt: Number(r.at),
      })),
    },
    score: { thisMonth: num(s?.this_month), lastMonth: num(s?.last_month) },
    week: { days, submitted: days.map((d) => byDay.get(d) ?? 0) },
    funnel: { invited: f!.invited, started: f!.started, submitted: f!.submitted, decided: f!.decided },
    activeProjects: cards.map((c) => ({ ...c, since: Number(c.since) })),
    decisions: decided.map((d) => ({
      attemptId: d.id,
      by: d.by,
      candidateName: d.candidate,
      projectName: d.project,
      decision: d.decision,
      at: Number(d.at),
    })),
  };
}
