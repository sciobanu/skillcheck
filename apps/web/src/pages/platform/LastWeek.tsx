import type { PlatformLastWeek } from "../../api";

type Series = "organizations" | "projects" | "candidates";
const SERIES: Array<[Series, string, string]> = [
  ["organizations", "New organizations", "organizations signed up"],
  ["projects", "New projects", "projects created"],
  ["candidates", "New candidates", "candidates added"],
];

/** `2026-12-07` → `Mon Dec 7`, the UTC day as written. */
const dayLabel = (d: string) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });

/** One series: the week's total, the change on the week before, and a bar per day. */
function Tile({ title, noun, values, previous, days }: { title: string; noun: string; values: number[]; previous: number; days: string[] }) {
  const total = values.reduce((s, v) => s + v, 0);
  const top = Math.max(...values, 1);
  const diff = total - previous;
  const change = `${diff >= 0 ? "+" : "−"}${Math.abs(diff)} vs the 7 days before`;
  return (
    <figure className="lw" aria-label={`${title}: ${total} in the last 7 days, ${change}. By day: ${days.map((d, i) => `${dayLabel(d)} ${values[i]}`).join(", ")}`}>
      <figcaption>
        <span className="muted">{title}</span>
        <span className="lw-num">
          <b>{total}</b>
          <span className="muted">{change}</span>
        </span>
      </figcaption>
      <ul className="lw-cols" aria-hidden="true">
        {days.map((d, i) => (
          <li key={d} title={`${dayLabel(d)}: ${values[i]} ${noun}`}>
            <span className="lw-bw">
              <span className="lw-bar" style={{ height: `${(values[i]! / top) * 100}%` }} />
            </span>
            <span className="lw-dl">{dayLabel(d).slice(0, 1)}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** The last 7 days across all companies: new organizations, projects and candidates per day. */
export function LastWeek({ data }: { data: PlatformLastWeek }) {
  const first = data.days[0]!;
  const last = data.days[data.days.length - 1]!;
  return (
    <section className="lw-card" aria-labelledby="lw-h">
      <h2 id="lw-h">Last week</h2>
      <p className="muted">{short(first)} – {short(last)}, across all companies. Hover a bar for that day.</p>
      <div className="lw-grid">
        {SERIES.map(([key, title, noun]) => (
          <Tile key={key} title={title} noun={noun} values={data[key]} previous={data.previous[key]} days={data.days} />
        ))}
      </div>
    </section>
  );
}
