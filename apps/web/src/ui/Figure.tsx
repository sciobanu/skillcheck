import type { ChartFigure, Figure as FigureData, SvgFigure } from "@skillcheck/engine";
import { svgDataUrl } from "./svgDataUrl";
import "./figure.css";

/** A question's figure: a drawing from the file, or a chart drawn from its numbers. */
export function Figure({ figure }: { figure: FigureData }) {
  return figure.type === "svg" ? <Drawing figure={figure} /> : <Chart figure={figure} />;
}

/** The file's SVG, shown as an image: scripts and links in an image never run or load. */
function Drawing({ figure }: { figure: SvgFigure }) {
  return (
    <figure className="fig">
      <img className="fig-svg" src={svgDataUrl(figure.svg)} alt={figure.alt} />
    </figure>
  );
}

const W = 600;
const H = 300;
const M = { top: 16, right: 16, bottom: 36, left: 48 };
const PW = W - M.left - M.right;
const PH = H - M.top - M.bottom;
const series = (i: number) => `var(--viz-${i + 1})`;
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

/** Axis ticks at a 1, 2 or 5 step that cover lo..hi, always including 0. */
export function ticks(lo: number, hi: number): number[] {
  const min = Math.min(0, lo);
  const max = Math.max(0, hi);
  if (min === max) return [0, 1];
  // Divided before subtracting, so values near the largest number don't overflow; at most 20 ticks whatever the input.
  const raw = max / 5 - min / 5;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let k = Math.floor(min / step), last = Math.ceil(max / step); k <= last && out.length < 20; k++) {
    const v = Number((k * step).toPrecision(12));
    if (Number.isFinite(v)) out.push(v);
  }
  return out.length > 1 ? out : [0, 1];
}

function Chart({ figure }: { figure: ChartFigure }) {
  const unit = figure.unit ? ` ${figure.unit}` : "";
  return (
    <figure className="fig">
      <figcaption className="fig-t">
        {figure.title}
        {figure.unit && <span className="fig-unit"> ({figure.unit})</span>}
      </figcaption>
      {figure.chart !== "pie" && figure.series.length > 1 && (
        <ul className="fig-legend" aria-hidden="true">
          {figure.series.map((s, i) => (
            <li key={s.name}>
              <span className="fig-sw" style={{ background: series(i) }} />
              {s.name}
            </li>
          ))}
        </ul>
      )}
      {figure.chart === "pie" ? <Pie figure={figure} /> : <Plot figure={figure} />}
      <table className="visually-hidden">
        <caption>{figure.title}</caption>
        <thead>
          <tr>
            <th scope="col">{figure.chart === "line" ? "Point" : "Category"}</th>
            {figure.series.map((s) => (
              <th key={s.name} scope="col">{s.name}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {figure.labels.map((l, r) => (
            <tr key={l}>
              <th scope="row">{l}</th>
              {figure.series.map((s) => (
                <td key={s.name}>{fmt(s.values[r]!) + unit}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** A bar or line chart on one value axis. */
function Plot({ figure }: { figure: ChartFigure }) {
  const all = figure.series.flatMap((s) => s.values);
  const t = ticks(Math.min(...all), Math.max(...all));
  const lo = t[0]!;
  const hi = t[t.length - 1]!;
  const y = (v: number) => M.top + PH - ((v - lo) / (hi - lo)) * PH;
  const band = PW / figure.labels.length;
  const cx = (i: number) => M.left + band * (i + 0.5);
  const n = figure.series.length;
  const barW = Math.min(36, (band * 0.72 - 2 * (n - 1)) / n);
  const showValues = figure.chart === "bar" && figure.labels.length * n <= 16;
  return (
    <svg className="fig-plot" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {t.map((v) => (
        <g key={v}>
          <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} className={v === 0 ? "fig-base" : "fig-grid"} />
          <text x={M.left - 8} y={y(v) + 4} textAnchor="end" className="fig-ax">{fmt(v)}</text>
        </g>
      ))}
      {figure.labels.map((l, i) => (
        <text key={l} x={cx(i)} y={H - M.bottom + 20} textAnchor="middle" className="fig-ax">{l}</text>
      ))}
      {figure.chart === "bar"
        ? figure.series.map((s, si) =>
            s.values.map((v, i) => {
              const x = cx(i) - (n * barW + 2 * (n - 1)) / 2 + si * (barW + 2);
              const top = Math.min(y(v), y(0));
              const h = Math.abs(y(v) - y(0));
              const r = Math.min(4, h, barW / 2);
              return (
                <g key={`${s.name}-${i}`}>
                  <path
                    d={`M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + barW - r}Q${x + barW},${top} ${x + barW},${top + r}V${top + h}Z`}
                    fill={series(si)}
                  />
                  {showValues && (
                    <text x={x + barW / 2} y={top - 6} textAnchor="middle" className="fig-val">{fmt(v)}</text>
                  )}
                </g>
              );
            }),
          )
        : figure.series.map((s, si) => (
            <g key={s.name} fill={series(si)} stroke={series(si)}>
              <polyline fill="none" strokeWidth={2} points={s.values.map((v, i) => `${cx(i)},${y(v)}`).join(" ")} />
              {s.values.map((v, i) => (
                <circle key={i} cx={cx(i)} cy={y(v)} r={4} className="fig-dot" />
              ))}
            </g>
          ))}
    </svg>
  );
}

/** A pie of one series, its slices named in a legend with value and share. */
function Pie({ figure }: { figure: ChartFigure }) {
  const values = figure.series[0]!.values;
  const total = values.reduce((a, b) => a + b, 0);
  const R = 110;
  const C = { x: 150, y: 140 };
  let angle = -Math.PI / 2;
  const slices = values.map((v, i) => {
    const a0 = angle;
    angle += total ? (v / total) * 2 * Math.PI : 0;
    const p = (a: number) => `${C.x + R * Math.cos(a)},${C.y + R * Math.sin(a)}`;
    const large = angle - a0 > Math.PI ? 1 : 0;
    const d =
      v === total
        ? `M${C.x - R},${C.y}a${R},${R} 0 1,0 ${2 * R},0a${R},${R} 0 1,0 ${-2 * R},0`
        : `M${C.x},${C.y}L${p(a0)}A${R},${R} 0 ${large},1 ${p(angle)}Z`;
    return { d, i, v };
  });
  return (
    <svg className="fig-plot" viewBox="0 0 600 280" aria-hidden="true">
      {slices.filter((s) => s.v > 0).map((s) => (
        <path key={s.i} d={s.d} fill={series(s.i)} className="fig-slice" />
      ))}
      {figure.labels.map((l, i) => (
        <g key={l} transform={`translate(300 ${40 + i * 28})`}>
          <rect width={14} height={14} rx={3} y={-11} fill={series(i)} />
          <text x={22} className="fig-lg">
            {l}: {fmt(values[i]!)}
            {total ? ` (${Math.round((values[i]! / total) * 100)}%)` : ""}
          </text>
        </g>
      ))}
    </svg>
  );
}
