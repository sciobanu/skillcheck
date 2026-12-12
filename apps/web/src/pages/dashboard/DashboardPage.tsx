import { Anchor, Avatar, Button, Group, Paper, Progress, SimpleGrid, Stack, Text, ThemeIcon, Title } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router-dom";
import { getDashboard, type Dashboard } from "../../api";
import { useMe } from "../../shell/useMe";
import { Icon, type IconName } from "../../ui/Icon";
import { Figure, Stat } from "../../ui/Stat";
import { StateError, StateLoading } from "../../ui/StateCard";
import { ProjectStateBadge } from "../projects/ProjectStateBadge";
import "./dashboard.css";
import { Referrals } from "./Referrals";

const DAY_MS = 86_400_000;
const DECISION: Record<Dashboard["decisions"][number]["decision"], string> = {
  advance: "Advanced",
  hold: "On hold",
  reject: "Rejected",
};

const dateLong = (t: number) => new Date(t).toLocaleDateString("en", { weekday: "long", day: "numeric", month: "long" });
const dateShort = (t: number) => new Date(t).toLocaleDateString("en", { month: "short", day: "numeric" });
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** "Today, 09:41", "Yesterday" or "Dec 8". */
export function when(t: number, now = Date.now()): string {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (t >= start.getTime()) return `Today, ${new Date(t).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })}`;
  if (t >= start.getTime() - DAY_MS) return "Yesterday";
  return dateShort(t);
}

function greeting(now: Date): string {
  const h = now.getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Score colour by band: the percentage is always written beside it. */
const band = (pct: number) => (pct >= 70 ? "green" : pct >= 50 ? "orange" : "red");

function Ring({ usage }: { usage: Dashboard["usage"] }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const used = usage.cap ? Math.min(1, usage.started / usage.cap) : 0;
  const label = `${usage.started} of ${usage.cap} candidates this month${usage.credits ? `, plus ${plural(usage.credits, "credit")}` : ""}`;
  return (
    <div className="dh-ring" role="img" aria-label={label}>
      <svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true">
        <circle className="dh-ring-track" cx="70" cy="70" r={r} fill="none" strokeWidth="12" />
        <circle
          className="dh-ring-val"
          cx="70"
          cy="70"
          r={r}
          fill="none"
          strokeWidth="12"
          strokeLinecap="round"
          strokeDasharray={`${(c * used).toFixed(1)} ${c.toFixed(1)}`}
          transform="rotate(-90 70 70)"
        />
      </svg>
      <div className="dh-ring-n" aria-hidden="true">
        <b>
          {usage.started}
          <small>/{usage.cap}</small>
        </b>
        <span>this month</span>
      </div>
      <div className="dh-ring-c" aria-hidden="true">
        <i />
        {usage.credits > 0 ? `+${plural(usage.credits, "credit")}` : "No extra credits"}
      </div>
    </div>
  );
}

/** The solid white button, and the outline-on-gradient one (a translucent white fill and border). */
const WHITE = { variant: "white" } as const;
const GHOST = {
  variant: "outline",
  color: "white",
  style: {
    "--button-bg": "color-mix(in srgb, var(--mantine-color-white) 14%, transparent)",
    "--button-hover": "color-mix(in srgb, var(--mantine-color-white) 24%, transparent)",
    "--button-bd": "1px solid color-mix(in srgb, var(--mantine-color-white) 60%, transparent)",
  } as CSSProperties,
} as const;

function Hero({ d, name }: { d: Dashboard; name: string }) {
  const now = new Date();
  const first = name.split(/\s+/)[0] || name;
  const fresh = d.projects.active + d.projects.ready + d.projects.draft === 0;
  const waiting = d.waiting.items[0];
  return (
    <Paper component="section" className="dh" aria-labelledby="dh-h">
      <div className="dh-main">
        <Text component="span" className="dh-date" size="sm" fw={500}>
          <Icon name="auto_awesome" size={15} />
          {dateLong(now.getTime())}
        </Text>
        <Title order={1} id="dh-h" className="dh-title">
          {fresh ? `Welcome to Vettora, ${first}` : `${greeting(now)}, ${first}`}
        </Title>
        {fresh ? (
          <ol className="dh-steps">
            <li>Create a project for the role you're hiring for.</li>
            <li>Add a test: write it with your favorite AI tool, or start from a ready-made one.</li>
            <li>Invite candidates by email and see each score as they submit.</li>
          </ol>
        ) : (
          <Text component="p" className="dh-text" m={0}>
            <b>{plural(d.submittedToday, "candidate")} submitted</b> today and{" "}
            {d.waiting.count === 0 ? (
              <>nothing is waiting for your decision.</>
            ) : (
              <b>
                {d.waiting.count} {d.waiting.count === 1 ? "is" : "are"} waiting for your decision.
              </b>
            )}
          </Text>
        )}
        <Group className="dh-actions" gap="sm">
          {waiting && (
            <Button component={Link} to={`/app/evaluations/${waiting.attemptId}`} {...WHITE} leftSection={<Icon name="check" size={18} />}>
              Review {plural(d.waiting.count, "candidate")}
            </Button>
          )}
          {!fresh && (
            <Button component={Link} to="/app/candidates" {...(waiting ? GHOST : WHITE)} leftSection={<Icon name="send" size={18} />}>
              Invite candidates
            </Button>
          )}
          <Button
            component={Link}
            to="/app/projects"
            state={{ create: true }}
            {...(fresh ? WHITE : GHOST)}
            leftSection={<Icon name="add" size={18} />}
          >
            New project
          </Button>
        </Group>
      </div>
      <Ring usage={d.usage} />
    </Paper>
  );
}

function Kpi({ icon, color, title, value, note }: { icon: IconName; color?: string; title: string; value: string; note: string }) {
  return (
    <Stat
      label={title}
      icon={
        <ThemeIcon variant="light" size={36} radius="md" color={color}>
          <Icon name={icon} size={20} />
        </ThemeIcon>
      }
    >
      <Figure value={value} size={40} />
      <Text size="sm" c="dimmed">
        {note}
      </Text>
    </Stat>
  );
}

function Kpis({ d }: { d: Dashboard }) {
  const now = Date.now();
  const oldestDays = d.waiting.oldestAt === null ? 0 : Math.floor((now - d.waiting.oldestAt) / DAY_MS);
  const { thisMonth, lastMonth } = d.score;
  const diff = thisMonth !== null && lastMonth !== null ? thisMonth - lastMonth : null;
  return (
    <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
      <Kpi
        icon="folder"
        title="Active projects"
        value={String(d.projects.active)}
        note={
          d.projects.activatedThisMonth > 0
            ? `+${d.projects.activatedThisMonth} this month`
            : d.projects.ready > 0
              ? `${d.projects.ready} ready to start`
              : "None started this month"
        }
      />
      <Kpi
        icon="hourglass_top"
        color="blue"
        title="Candidates in progress"
        value={String(d.inProgress.count)}
        note={`${d.inProgress.startedToday} started today`}
      />
      <Kpi
        icon="fact_check"
        color="orange"
        title="Waiting for your decision"
        value={String(d.waiting.count)}
        note={
          d.waiting.count === 0
            ? "All caught up"
            : oldestDays === 0
              ? "Oldest from today"
              : `Oldest ${plural(oldestDays, "day")} ago`
        }
      />
      <Kpi
        icon="gauge"
        color="green"
        title="Average score this month"
        value={thisMonth === null ? "—" : `${thisMonth}%`}
        note={
          diff === null
            ? thisMonth === null
              ? "No submissions yet"
              : "First month with scores"
            : `${diff >= 0 ? "+" : "−"}${Math.abs(diff)} pts vs last month`
        }
      />
    </SimpleGrid>
  );
}

/** A card with a heading (and, at the right, a link or a note). */
function Card({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <Paper component="section" p="lg" aria-labelledby={id}>
      <Group justify="space-between" gap="sm" mb="sm">
        <Title order={2} id={id} fz={18} fw={600}>
          {title}
        </Title>
        {aside}
      </Group>
      {children}
    </Paper>
  );
}

function More({ to, children }: { to: string; children: string }) {
  return (
    <Anchor component={Link} to={to} className="dc-more" size="sm" fw={500}>
      {children} <Icon name="arrow_forward" size={16} />
    </Anchor>
  );
}

function Waiting({ d }: { d: Dashboard }) {
  return (
    <Card id="dw-h" title="Waiting for your decision" aside={<More to="/app/candidates">All candidates</More>}>
      {d.waiting.items.length === 0 ? (
        <Text component="p" c="dimmed" my="xs">
          Nothing to review. New submissions show up here.
        </Text>
      ) : (
        <ul className="dw">
          {d.waiting.items.map((w) => (
            <li key={w.attemptId}>
              <Avatar size={36} aria-hidden="true">
                {initials(w.candidateName)}
              </Avatar>
              <span className="dw-n">
                <Text component="b" fw={500}>
                  {w.candidateName}
                </Text>
                <Text component="small" size="xs" c="dimmed">
                  {w.projectName} · {when(w.submittedAt)}
                </Text>
              </span>
              <span className="dw-s">
                <Progress value={Math.max(2, w.percent)} color={band(w.percent)} size={8} flex={1} aria-hidden="true" />
                <b>{w.percent}%</b>
              </span>
              <Button
                component={Link}
                to={`/app/evaluations/${w.attemptId}`}
                variant="default"
                size="xs"
                aria-label={`Open ${w.candidateName}'s result`}
              >
                Open
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase();
}

function Week({ d }: { d: Dashboard }) {
  const top = Math.max(...d.week.submitted, 1);
  const total = d.week.submitted.reduce((s, v) => s + v, 0);
  const f = d.funnel;
  const steps: Array<[string, number, string]> = [
    ["Invited", f.invited, "var(--mantine-primary-color-8)"],
    ["Started", f.started, "var(--mantine-primary-color-6)"],
    ["Submitted", f.submitted, "var(--mantine-primary-color-4)"],
    ["Decided", f.decided, "teal"],
  ];
  return (
    <Card
      id="dwk-h"
      title="This week"
      aside={
        <Text size="sm" c="dimmed">
          {plural(total, "submission")} in 7 days
        </Text>
      }
    >
      <ul
        className="lw-cols dwk"
        role="img"
        aria-label={`Submissions per day: ${d.week.days.map((day, i) => `${dayLabel(day)} ${d.week.submitted[i]}`).join(", ")}`}
      >
        {d.week.days.map((day, i) => (
          <li key={day} title={`${dayLabel(day)}: ${plural(d.week.submitted[i]!, "submission")}`}>
            <span className="lw-bw">
              <span className="lw-bar" style={{ height: `${(d.week.submitted[i]! / top) * 100}%` }} />
            </span>
            <span className="lw-dl">{dayLabel(day).slice(0, 1)}</span>
          </li>
        ))}
      </ul>
      <Title order={3} fz={14} fw={600} mt={28} mb={6}>
        Invitations sent this month
      </Title>
      {f.invited === 0 ? (
        <Text component="p" size="sm" c="dimmed" m={0}>
          No invitations sent yet this month.
        </Text>
      ) : (
        <dl className="dfn">
          {steps.map(([label, v, color]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <Progress value={(v / f.invited) * 100} color={color} size={14} flex={1} aria-hidden="true" />
                <b>{v}</b>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </Card>
  );
}

function Projects({ d }: { d: Dashboard }) {
  if (d.activeProjects.length === 0) return null;
  return (
    <section aria-labelledby="dp-h">
      <Group justify="space-between" gap="sm" mb="sm">
        <Title order={2} id="dp-h" fz={18} fw={600}>
          Active projects
        </Title>
        <More to="/app/projects">All projects</More>
      </Group>
      <div className="dps">
        {d.activeProjects.map((p) => (
          <Paper key={p.id} component={Link} to={`/app/projects/${p.id}`} className="dp" p="md">
            <Group justify="space-between" align="flex-start" wrap="nowrap" gap="xs">
              <Text component="b" fw={500} fz={16}>
                {p.name}
              </Text>
              <ProjectStateBadge status={p.status === "active" ? "active" : "ready"} />
            </Group>
            <Progress.Root size={10} aria-hidden="true">
              <Progress.Section value={p.invited ? (p.submitted / p.invited) * 100 : 0} color="var(--mantine-primary-color-6)" />
              <Progress.Section
                value={p.invited ? ((p.started - p.submitted) / p.invited) * 100 : 0}
                color="var(--mantine-primary-color-3)"
              />
            </Progress.Root>
            <Text component="span" size="sm" c="dimmed">
              <Text component="b" fw={500} c="var(--mantine-color-text)">
                {p.submitted}
              </Text>{" "}
              submitted · {p.started} started · {p.invited} invited
            </Text>
            <Text component="span" size="sm" c="dimmed">
              {p.status === "active" ? "Active" : "Ready"} since {dateShort(p.since)}
            </Text>
          </Paper>
        ))}
      </div>
    </section>
  );
}

function Decisions({ d }: { d: Dashboard }) {
  return (
    <Card id="dd-h" title="Recent decisions">
      {d.decisions.length === 0 ? (
        <Text component="p" c="dimmed" my="xs">
          Decisions your team makes on results show up here.
        </Text>
      ) : (
        <ul className="dd">
          {d.decisions.map((x) => (
            <li key={x.attemptId}>
              <Avatar size={30} aria-hidden="true">
                {initials(x.by)}
              </Avatar>
              <span>
                <b>{x.by}</b> marked{" "}
                <Anchor component={Link} to={`/app/evaluations/${x.attemptId}`} inherit>
                  {x.candidateName}
                </Anchor>{" "}
                as <b>{DECISION[x.decision]}</b>
                <Text component="small" c="dimmed" size="sm">
                  {x.projectName} · {when(x.at)}
                </Text>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The company's home: what needs attention, how hiring is going, and referrals. */
export function DashboardPage() {
  const me = useMe().data;
  const workspaceId = me?.currentWorkspaceId;
  const q = useQuery({ queryKey: ["dashboard", workspaceId], queryFn: getDashboard, enabled: !!workspaceId });

  if (q.isError) return <StateError message={q.error.message} />;
  if (!q.data || !me) return <StateLoading text="Loading…" />;
  const d = q.data;
  return (
    <Stack className="dash" gap="lg">
      <Hero d={d} name={me.user.name} />
      <Kpis d={d} />
      <div className="dg2">
        <Waiting d={d} />
        <Week d={d} />
      </div>
      <Projects d={d} />
      <Referrals />
      <Decisions d={d} />
    </Stack>
  );
}
