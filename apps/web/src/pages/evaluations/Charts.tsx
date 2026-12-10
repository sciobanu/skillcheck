import type { EvaluationDetail } from "../../api";
import { Icon } from "../../ui/Icon";
import { dur } from "../take/format";

type Graded = EvaluationDetail & { grade: NonNullable<EvaluationDetail["grade"]> };

const MINUTE = 60_000;
/** `part` as a percentage of `whole`, clamped to 0–100. */
export const pct = (part: number, whole: number) => (whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0);

/** Points per section out of its maximum, with the section minimum from the HR-only thresholds. */
export function SectionPoints({ e }: { e: Graded }) {
  const minimums = e.drawn.hrOnly?.minimumSectionPoints ?? {};
  return (
    <figure className="ch-fig" aria-label="Points by section, each bar out of the section's maximum">
      <figcaption>
        <b>Points by section</b>
        <span className="muted small">Points out of each section's maximum. The line marks a section's minimum.</span>
      </figcaption>
      {e.grade.sections.map((s) => {
        const min = minimums[s.id];
        const below = min !== undefined && s.points < min;
        const title = `${s.id} · ${s.title}: ${s.points} of ${s.max} points${min !== undefined ? `, minimum ${min}` : ""}`;
        return (
          <div className="ch-row" key={s.id} title={title}>
            <span>{s.id} · {s.title}</span>
            <span className="ch-track">
              <span className="ch-fill" style={{ width: `${pct(s.points, s.max)}%` }} />
              {min !== undefined && (
                <>
                  <span className="ch-min" style={{ left: `${pct(min, s.max)}%` }} />
                  <span className="ch-minlbl" style={{ left: `calc(${pct(min, s.max)}% + 6px)` }}>min {min}</span>
                </>
              )}
            </span>
            <span className="ch-val">
              <b>{s.points}</b> <span className="muted">/ {s.max}</span>
              {below && (
                <span role="img" aria-label="Below the minimum" className="ch-below"><Icon name="cancel" size={16} /></span>
              )}
            </span>
          </div>
        );
      })}
    </figure>
  );
}

/** Time used per section against its limit (scaled by the candidate's time factor). */
export function SectionTime({ e }: { e: Graded }) {
  const factor = e.clock.timeFactor || 1;
  return (
    <figure className="ch-fig" aria-label="Time used of the limit, per section">
      <figcaption>
        <b>Time used of the limit</b>
        <span className="muted small">The full track is the section's time limit.</span>
      </figcaption>
      {e.drawn.sections.map((s) => {
        const used = e.clock.sectionTimes[s.id];
        const limit = s.timeLimitMinutes ? s.timeLimitMinutes * MINUTE * factor : undefined;
        const out = e.clock.timedOut.includes(s.id);
        const title =
          used === undefined
            ? `${s.id}: no time recorded`
            : `${s.id}: ${dur(used)} used${limit ? ` of ${dur(limit)}` : ", no time limit"}${out ? ", time ran out" : ""}`;
        return (
          <div className="ch-row" key={s.id} title={title}>
            <span>{s.id} · {s.title}</span>
            <span className="ch-track">
              {used !== undefined && limit !== undefined && <span className="ch-fill" style={{ width: `${pct(used, limit)}%` }} />}
            </span>
            <span className="ch-val">
              {used === undefined ? "—" : dur(used)}
              {limit !== undefined && <span className="muted"> of {dur(limit)}</span>}
              {out && <span className="chip warn s">time out</span>}
            </span>
          </div>
        );
      })}
    </figure>
  );
}

export function ResultCharts({ e }: { e: Graded }) {
  return (
    <div className="ch-grid">
      <SectionPoints e={e} />
      <SectionTime e={e} />
    </div>
  );
}

export type Timeline = {
  segs: { id: string; title: string; from: number; to: number }[];
  away: { from: number; to: number }[];
  total: number;
  ticks: number[];
};

/** The attempt timeline in ms from the start: section segments end to end, the periods away from the page and 5-minute ticks; null when no time was used. */
export function timelineData(e: Pick<EvaluationDetail, "drawn" | "clock" | "events">): Timeline | null {
  const { startedAt, submittedAt, sectionTimes } = e.clock;
  const end = submittedAt ?? startedAt;
  const segs: Timeline["segs"] = [];
  let at = 0;
  for (const s of e.drawn.sections) {
    const ms = sectionTimes[s.id];
    if (!ms) continue;
    segs.push({ id: s.id, title: s.title, from: at, to: at + ms });
    at += ms;
  }
  const total = Math.max(at, end - startedAt);
  if (total <= 0) return null;

  const away: Timeline["away"] = [];
  let open: number | null = null;
  for (const ev of [...e.events].sort((a, b) => a.t - b.t)) {
    if (ev.k === "leave" && open === null) open = ev.t - startedAt;
    else if (ev.k === "return" && open !== null) {
      away.push({ from: open, to: ev.t - startedAt });
      open = null;
    }
  }
  if (open !== null) away.push({ from: open, to: Math.max(open, end - startedAt) });

  const ticks: number[] = [];
  for (let t = 0; t <= total; t += 5 * MINUTE) ticks.push(t);
  return { segs, away, total, ticks };
}

/** Section segments end to end on a time axis, with the periods the candidate was away from the page. */
export function AttemptTimeline({ e }: { e: Graded }) {
  const tl = timelineData(e);
  if (!tl) return null;
  const { segs, away, total, ticks } = tl;

  const label =
    `Timeline of the ${dur(total)} attempt: ` +
    segs.map((s) => `section ${s.id} from ${dur(s.from)} to ${dur(s.to)}`).join(", ") +
    (away.length ? `; away from the page ${away.map((a) => `${dur(a.from)} to ${dur(a.to)}`).join(" and ")}` : "; no time away from the page");

  return (
    <figure className="tl" aria-label={label}>
      <div className="tl-bar">
        {segs.map((s, i) => {
          const first = i === 0 ? 4 : 0;
          const last = i === segs.length - 1 ? 4 : 0;
          return (
            <span
              key={s.id}
              className="tl-seg"
              style={{
                left: `${pct(s.from, total)}%`,
                width: `${pct(s.to - s.from, total)}%`,
                borderRadius: `${first}px ${last}px ${last}px ${first}px`,
              }}
              title={`Section ${s.id} · ${dur(s.from)}–${dur(s.to)}`}
            >
              {s.id} · {s.title}
            </span>
          );
        })}
        {away.map((a, i) => (
          <span key={i}>
            <span
              className="tl-away"
              style={{ left: `${pct(a.from, total)}%`, width: `${pct(a.to - a.from, total)}%` }}
              title={`Away ${dur(a.from)}–${dur(a.to)} (${dur(a.to - a.from)})`}
            />
            <span className="tl-away-l" style={{ left: `${pct((a.from + a.to) / 2, total)}%` }}>away {dur(a.to - a.from)}</span>
          </span>
        ))}
      </div>
      <div className="tl-axis" aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ left: `${pct(t, total)}%` }}>{dur(t)}</span>
        ))}
      </div>
      <figcaption className="tl-legend">
        <span><i className="tl-sw" />Section in progress</span>
        <span><i className="tl-sw tl-sw-away" />Away from the page</span>
      </figcaption>
    </figure>
  );
}
