import { Badge, Text } from "@mantine/core";
import { activityLog } from "@skillcheck/engine";
import type { EvaluationDetail } from "../../api";
import { Icon } from "../../ui/Icon";
import { dur } from "../take/format";
import "./charts.css";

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
        <Text component="span" size="sm" c="dimmed">Points out of each section's maximum. The line marks a section's minimum.</Text>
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
                  {/* Past the middle the label goes left of the line, so it stays off the points next to the track. */}
                  <span
                    className="ch-minlbl"
                    style={pct(min, s.max) > 50 ? { right: `calc(${100 - pct(min, s.max)}% + 6px)` } : { left: `calc(${pct(min, s.max)}% + 6px)` }}
                  >
                    min {min}
                  </span>
                </>
              )}
            </span>
            <span className="ch-val">
              <b>{s.points}</b> <Text component="span" c="dimmed" fz="inherit">/ {s.max}</Text>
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
        <Text component="span" size="sm" c="dimmed">The full track is the section's time limit.</Text>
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
              {limit !== undefined && <Text component="span" c="dimmed" fz="inherit"> of {dur(limit)}</Text>}
              {out && <Badge size="sm" color="yellow">time out</Badge>}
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

export type Period = { from: number; to: number };
export type Timeline = {
  segs: { id: string; title: string; from: number; to: number }[];
  away: Period[];
  closed: Period[];
  /** Copy and paste moments. */
  marks: { t: number; k: "copy" | "paste" | "capture" | "select" }[];
  total: number;
  ticks: number[];
};

/**
 * The attempt timeline in ms from the start: section segments end to end, the periods away from the page and with
 * the page closed, the copy and paste moments and 5-minute ticks; null when no time was used.
 */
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

  const log = activityLog(e.events, end);
  const rel = (p: Period): Period => ({ from: p.from - startedAt, to: p.to - startedAt });
  const marks = log.lines.flatMap((l) => (l.k === "copy" || l.k === "paste" || l.k === "capture" || l.k === "select" ? [{ t: l.t - startedAt, k: l.k }] : []));

  const ticks: number[] = [];
  for (let t = 0; t <= total; t += 5 * MINUTE) ticks.push(t);
  return { segs, away: log.away.map(rel), closed: log.closed.map(rel), marks, total, ticks };
}

/**
 * Rows for labels centred at `x` (percent of the track) and `w` wide (percent): a label that would run into the one
 * before it on the first row moves to the second.
 */
export function labelRows(items: { x: number; w: number }[]): number[] {
  let prev: { right: number; row: number } | null = null;
  return items.map(({ x, w }) => {
    const row = prev && prev.row === 0 && x - w / 2 < prev.right ? 1 : 0;
    prev = { right: x + w / 2, row };
    return row;
  });
}

/** Centres a label on `x` (percent), or keeps it inside the track when it would stick out at an edge. */
const anchor = (x: number, w: number) => ({
  left: `${x}%`,
  transform: x - w / 2 < 0 ? "none" : x + w / 2 > 100 ? "translateX(-100%)" : "translateX(-50%)",
});

/** Label width as a percentage of a track about `trackPx` wide, at `px` font size. */
const labelW = (text: string, px: number, trackPx = 620) => ((text.length * px * 0.6 + 8) / trackPx) * 100;

/**
 * Section letters on a time axis in fixed green, with the periods away from the page (red) and closed (striped red),
 * copy and paste marks, keys and the section names. The colours don't follow the workspace brand.
 */
export function AttemptTimeline({ e }: { e: Graded }) {
  const tl = timelineData(e);
  if (!tl) return null;
  const { segs, away, closed, marks, total, ticks } = tl;

  const label =
    `Timeline of the ${dur(total)} attempt: ` +
    segs.map((s) => `section ${s.id} from ${dur(s.from)} to ${dur(s.to)}`).join(", ") +
    (away.length ? `; away from the page ${away.map((a) => `${dur(a.from)} to ${dur(a.to)}`).join(" and ")}` : "; no time away from the page") +
    (closed.length ? `; page closed ${closed.map((a) => `${dur(a.from)} to ${dur(a.to)}`).join(" and ")}` : "") +
    (marks.length ? `; ${marks.map((m) => `${MARK_TEXT[m.k].toLowerCase()} at ${dur(m.t)}`).join(", ")}` : "");

  const periods = [
    ...away.map((p) => ({ ...p, closed: false })),
    ...closed.map((p) => ({ ...p, closed: true })),
  ].sort((a, b) => a.from - b.from);
  const topBoxes = periods.map((p) => ({ x: pct((p.from + p.to) / 2, total), w: labelW(`${p.closed ? "closed" : "away"} ${dur(p.to - p.from)}`, 12) }));
  const bottomBoxes = marks.map((m) => ({ x: pct(m.t, total), w: labelW(m.k, 11) }));
  const tops = labelRows(topBoxes);
  const bottoms = labelRows(bottomBoxes);
  const lifted = tops.some((r) => r === 1);
  const lowered = bottoms.some((r) => r === 1);

  return (
    <figure className="tl" aria-label={label}>
      <div className={`tl-bar${lifted ? " tl-lift" : ""}`}>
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
              title={`Section ${s.id} · ${s.title} · ${dur(s.from)}–${dur(s.to)}`}
            >
              {s.id}
            </span>
          );
        })}
        {periods.map((p, i) => {
          const len = dur(p.to - p.from);
          return (
            <span key={i}>
              <span
                className={`tl-away${p.closed ? " tl-closed" : ""}`}
                style={{ left: `${pct(p.from, total)}%`, width: `${pct(p.to - p.from, total)}%` }}
                title={`${p.closed ? "Page closed" : "Away"} ${dur(p.from)}–${dur(p.to)} (${len})`}
              />
              <span
                className={`tl-away-l${tops[i] ? " tl-row2" : ""}`}
                style={anchor(topBoxes[i]!.x, topBoxes[i]!.w)}
              >
                {p.closed ? "closed" : "away"} {len}
              </span>
            </span>
          );
        })}
        {marks.map((m, i) => (
          <span key={`m${i}`}>
            <span className="tl-clip" style={{ left: `${pct(m.t, total)}%` }} title={`${MARK_TEXT[m.k]} at ${dur(m.t)}`} />
            <span className={`tl-clip-l${bottoms[i] ? " tl-row2" : ""}`} style={anchor(bottomBoxes[i]!.x, bottomBoxes[i]!.w)}>{m.k}</span>
          </span>
        ))}
      </div>
      <div className={`tl-axis${marks.length ? (lowered ? " tl-below2" : " tl-below") : ""}`} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ left: `${pct(t, total)}%` }}>{dur(t)}</span>
        ))}
      </div>
      <figcaption className="tl-legend">
        <span><i className="tl-sw" />Section in progress</span>
        {away.length > 0 && <span><i className="tl-sw tl-sw-away" />Away from the page</span>}
        {closed.length > 0 && <span><i className="tl-sw tl-sw-away tl-closed" />Page closed</span>}
        {marks.length > 0 && <span><i className="tl-sw tl-sw-clip" />{marksKey(marks)}</span>}
      </figcaption>
      <ul className="tl-names" aria-label="Sections">
        {e.drawn.sections.map((s) => (
          <li key={s.id}><b>{s.id}</b><span>{s.title}</span></li>
        ))}
      </ul>
    </figure>
  );
}

/** What a mark on the timeline stands for. */
export const MARK_TEXT = { copy: "Copied text", paste: "Pasted text", capture: "Screen capture key", select: "Selected text" } as const;

/** The legend entry for the marks shown. */
export const marksKey = (marks: { k: keyof typeof MARK_TEXT }[]): string => {
  const extra = [marks.some((m) => m.k === "select") ? "select" : "", marks.some((m) => m.k === "capture") ? "screen capture" : ""].filter(Boolean);
  if (!extra.length) return "Copied or pasted text";
  const all = ["Copy", "paste", ...extra];
  return `${all.slice(0, -1).join(", ")} or ${all.at(-1)}`;
};
