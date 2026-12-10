import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { getDashboard, type Dashboard } from "../../api";
import { useMe } from "../../shell/useMe";
import { Icon, type IconName } from "../../ui/Icon";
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
const band = (pct: number) => (pct >= 70 ? "ok" : pct >= 50 ? "wn" : "err");

function Ring({ usage }: { usage: Dashboard["usage"] }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const used = usage.cap ? Math.min(1, usage.started / usage.cap) : 0;
  const label = `${usage.started} of ${usage.cap} candidates this month${usage.credits ? `, plus ${plural(usage.credits, "credit")}` : ""}`;
  return (
    <div className="dh-ring" role="img" aria-label={label}>
      <svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true">
        <circle cx="70" cy="70" r={r} fill="none" stroke="rgb(255 255 255 / .22)" strokeWidth="12" />
        <circle
          cx="70"
          cy="70"
          r={r}
          fill="none"
          stroke="#fff"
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

function Hero({ d, name }: { d: Dashboard; name: string }) {
  const now = new Date();
  const first = name.split(/\s+/)[0] || name;
  const fresh = d.projects.active + d.projects.ready + d.projects.draft === 0;
  const waiting = d.waiting.items[0];
  return (
    <section className="dh" aria-labelledby="dh-h">
      <div className="dh-main">
        <span className="dh-date">
          <Icon name="auto_awesome" />
          {dateLong(now.getTime())}
        </span>
        <h1 id="dh-h">{fresh ? `Welcome to Vettora, ${first}` : `${greeting(now)}, ${first}`}</h1>
        {fresh ? (
          <ol className="dh-steps">
            <li>Create a project for the role you're hiring for.</li>
            <li>Add a test: write it with your favorite AI tool, or start from a ready-made one.</li>
            <li>Invite candidates by email and see each score as they submit.</li>
          </ol>
        ) : (
          <p>
            <b>{plural(d.submittedToday, "candidate")} submitted</b> today and{" "}
            {d.waiting.count === 0 ? (
              <>nothing is waiting for your decision.</>
            ) : (
              <b>
                {d.waiting.count} {d.waiting.count === 1 ? "is" : "are"} waiting for your decision.
              </b>
            )}
          </p>
        )}
        <div className="dh-actions">
          {waiting && (
            <Link className="dh-b w" to={`/app/evaluations/${waiting.attemptId}`}>
              <Icon name="check" />
              Review {plural(d.waiting.count, "candidate")}
            </Link>
          )}
          {!fresh && (
            <Link className={`dh-b ${waiting ? "g" : "w"}`} to="/app/candidates">
              <Icon name="send" />
              Invite candidates
            </Link>
          )}
          <Link className={`dh-b ${fresh ? "w" : "g"}`} to="/app/projects" state={{ create: true }}>
            <Icon name="add" />
            New project
          </Link>
        </div>
      </div>
      <Ring usage={d.usage} />
    </section>
  );
}

function Kpi({ icon, tone, title, value, note }: { icon: IconName; tone: string; title: string; value: string; note: string }) {
  return (
    <div className={`dk dk-${tone}`}>
      <div className="dk-t">
        <span className="dk-i"><Icon name={icon} /></span>
        <span>{title}</span>
      </div>
      <b className="dk-n">{value}</b>
      <span className="dk-d">{note}</span>
    </div>
  );
}

function Kpis({ d }: { d: Dashboard }) {
  const now = Date.now();
  const oldestDays = d.waiting.oldestAt === null ? 0 : Math.floor((now - d.waiting.oldestAt) / DAY_MS);
  const { thisMonth, lastMonth } = d.score;
  const diff = thisMonth !== null && lastMonth !== null ? thisMonth - lastMonth : null;
  return (
    <div className="dks">
      <Kpi
        icon="folder"
        tone="pr"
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
        tone="ter"
        title="Candidates in progress"
        value={String(d.inProgress.count)}
        note={`${d.inProgress.startedToday} started today`}
      />
      <Kpi
        icon="fact_check"
        tone="wn"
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
        tone="ok"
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
    </div>
  );
}

function Waiting({ d }: { d: Dashboard }) {
  return (
    <section className="dc" aria-labelledby="dw-h">
      <div className="dc-h">
        <h2 id="dw-h">Waiting for your decision</h2>
        <Link className="dc-more" to="/app/candidates">
          All candidates <Icon name="arrow_forward" />
        </Link>
      </div>
      {d.waiting.items.length === 0 ? (
        <p className="muted dc-empty">Nothing to review. New submissions show up here.</p>
      ) : (
        <ul className="dw">
          {d.waiting.items.map((w) => (
            <li key={w.attemptId}>
              <span className="dw-av" aria-hidden="true">{initials(w.candidateName)}</span>
              <span className="dw-n">
                <b>{w.candidateName}</b>
                <small className="muted">
                  {w.projectName} · {when(w.submittedAt)}
                </small>
              </span>
              <span className="dw-s">
                <span className="dw-bar" aria-hidden="true">
                  <i className={band(w.percent)} style={{ width: `${Math.max(2, w.percent)}%` }} />
                </span>
                <b>{w.percent}%</b>
              </span>
              <Link className="btn outlined dw-o" to={`/app/evaluations/${w.attemptId}`} aria-label={`Open ${w.candidateName}'s result`}>
                Open
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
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
    ["Invited", f.invited, "inv"],
    ["Started", f.started, "sta"],
    ["Submitted", f.submitted, "sub"],
    ["Decided", f.decided, "dec"],
  ];
  return (
    <section className="dc" aria-labelledby="dwk-h">
      <div className="dc-h">
        <h2 id="dwk-h">This week</h2>
        <span className="muted small">{plural(total, "submission")} in 7 days</span>
      </div>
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
      <h3 className="dfn-h">Invitations sent this month</h3>
      {f.invited === 0 ? (
        <p className="muted small">No invitations sent yet this month.</p>
      ) : (
        <dl className="dfn">
          {steps.map(([label, v, cls]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <span className="dfn-bar" aria-hidden="true">
                  <i className={cls} style={{ width: `${(v / f.invited) * 100}%` }} />
                </span>
                <b>{v}</b>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

function Projects({ d }: { d: Dashboard }) {
  if (d.activeProjects.length === 0) return null;
  return (
    <section aria-labelledby="dp-h" className="dps-wrap">
      <div className="dc-h">
        <h2 id="dp-h">Active projects</h2>
        <Link className="dc-more" to="/app/projects">
          All projects <Icon name="arrow_forward" />
        </Link>
      </div>
      <div className="dps">
        {d.activeProjects.map((p) => (
          <Link key={p.id} className="dp" to={`/app/projects/${p.id}`}>
            <span className="dp-t">
              <b>{p.name}</b>
              <span className={`chip ${p.status === "active" ? "ok" : "pri"}`}>{p.status === "active" ? "Active" : "Ready"}</span>
            </span>
            <span className="dp-bar" aria-hidden="true">
              <i className="sub" style={{ width: `${p.invited ? (p.submitted / p.invited) * 100 : 0}%` }} />
              <i className="sta" style={{ width: `${p.invited ? ((p.started - p.submitted) / p.invited) * 100 : 0}%` }} />
            </span>
            <span className="muted small">
              <b className="dp-n">{p.submitted}</b> submitted · {p.started} started · {p.invited} invited
            </span>
            <span className="muted small">
              {p.status === "active" ? "Active" : "Ready"} since {dateShort(p.since)}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

function Decisions({ d }: { d: Dashboard }) {
  return (
    <section className="dc" aria-labelledby="dd-h">
      <div className="dc-h">
        <h2 id="dd-h">Recent decisions</h2>
      </div>
      {d.decisions.length === 0 ? (
        <p className="muted dc-empty">Decisions your team makes on results show up here.</p>
      ) : (
        <ul className="dd">
          {d.decisions.map((x) => (
            <li key={x.attemptId}>
              <span className="dw-av sm" aria-hidden="true">{initials(x.by)}</span>
              <span>
                <b>{x.by}</b> marked <Link to={`/app/evaluations/${x.attemptId}`}>{x.candidateName}</Link> as{" "}
                <b>{DECISION[x.decision]}</b>
                <small className="muted">
                  {x.projectName} · {when(x.at)}
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The company's home: what needs attention, how hiring is going, and referrals. */
export function DashboardPage() {
  const me = useMe().data;
  const workspaceId = me?.currentWorkspaceId;
  const q = useQuery({ queryKey: ["dashboard", workspaceId], queryFn: getDashboard, enabled: !!workspaceId });

  if (q.isError) return <p className="alert" role="alert">{q.error.message}</p>;
  if (!q.data || !me) return <p role="status">Loading…</p>;
  const d = q.data;
  return (
    <div className="dash">
      <Hero d={d} name={me.user.name} />
      <Kpis d={d} />
      <div className="dg2">
        <Waiting d={d} />
        <Week d={d} />
      </div>
      <Projects d={d} />
      <Referrals />
      <Decisions d={d} />
    </div>
  );
}
