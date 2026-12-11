/** A chart Vettora draws from the file's numbers. */
export interface ChartFigure {
  type: 'chart';
  chart: 'bar' | 'line' | 'pie';
  title: string;
  labels: string[];
  series: { name: string; values: number[] }[];
  unit?: string;
}

/** A drawing written as SVG in the file, shown as an image (never inline, so nothing in it can run). */
export interface SvgFigure {
  type: 'svg';
  svg: string;
  alt: string;
}

export type Figure = ChartFigure | SvgFigure;

export const SVG_MAX_LENGTH = 20_000;
const CHART_KEYS = ['type', 'chart', 'title', 'labels', 'series', 'unit'];
const SVG_KEYS = ['type', 'svg', 'alt'];
const SVG_TAGS = new Set(['svg', 'g', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path', 'text', 'tspan', 'title']);

type Obj = Record<string, unknown>;
const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const txt = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** Errors in a question's `figure`, as in the checker of assessment-graphics-test-prompt.md. */
export function figureErrors(f: unknown, qa: string, printable: (s: string) => boolean): string[] {
  const at = `${qa}.figure`;
  if (!isObj(f)) return [`${at} must be an object.`];
  const e: string[] = [];
  const unknown = (keys: string[]) => Object.keys(f).filter(k => !keys.includes(k)).map(k => `${at}: unknown key "${k}".`);
  const okText = (x: unknown) => txt(x) && printable(x);

  if (f.type === 'chart') {
    e.push(...unknown(CHART_KEYS));
    const { chart, labels, series } = f;
    if (chart !== 'bar' && chart !== 'line' && chart !== 'pie') e.push(`${at}: "chart" must be bar, line or pie.`);
    if (!okText(f.title)) e.push(`${at}: "title" must be printable text.`);
    const maxLabels = chart === 'pie' ? 8 : 12;
    const labelsOk = Array.isArray(labels) && labels.length >= 2 && labels.length <= maxLabels && labels.every(okText);
    if (!labelsOk) e.push(`${at}: "labels" must be 2 to 12 printable strings (a pie 2 to 8).`);
    const maxSeries = chart === 'pie' ? 1 : 4;
    if (!(Array.isArray(series) && series.length >= 1 && series.length <= maxSeries)) {
      e.push(`${at}: "series" must have 1 to 4 items (a pie exactly 1).`);
    } else {
      series.forEach((s, i) => {
        const v = isObj(s) ? s.values : undefined;
        if (!isObj(s) || Object.keys(s).some(k => k !== 'name' && k !== 'values') || !okText(s.name))
          e.push(`${at}.series[${i}] needs a printable "name" and "values" only.`);
        if (!(Array.isArray(v) && Array.isArray(labels) && v.length === labels.length && v.every(isNum)))
          e.push(`${at}.series[${i}]: one number per label.`);
        else if ((chart === 'bar' || chart === 'pie') && v.some(x => (x as number) < 0))
          e.push(`${at}.series[${i}]: bar and pie values must be 0 or more.`);
      });
    }
    if ('unit' in f && !okText(f.unit)) e.push(`${at}: "unit" must be printable text.`);
  } else if (f.type === 'svg') {
    e.push(...unknown(SVG_KEYS));
    const s = f.svg;
    if (!okText(f.alt)) e.push(`${at}: "alt" must be printable text.`);
    if (typeof s !== 'string' || !s.trim().startsWith('<svg') || !s.trim().endsWith('</svg>')) {
      e.push(`${at}: "svg" must be one <svg>...</svg> element.`);
    } else {
      if (s.length > SVG_MAX_LENGTH) e.push(`${at}: the SVG is longer than 20 000 characters.`);
      if (!s.includes('viewBox')) e.push(`${at}: the <svg> needs a viewBox.`);
      const bad = [...s.matchAll(/<\s*([a-zA-Z][\w:-]*)/g)].map(m => m[1]!).filter(t => !SVG_TAGS.has(t));
      if (bad.length) e.push(`${at}: elements not allowed: ${[...new Set(bad)].sort().join(', ')}.`);
      if (/<\s*[!?]/.test(s)) e.push(`${at}: no comments, declarations or processing instructions in the SVG.`);
      if (/\son\w+\s*=|href|url\s*\(|javascript:/i.test(s)) e.push(`${at}: no event attributes, links or url(...) in the SVG.`);
      if (!printable(s.replace(/<[^>]*>/g, ''))) e.push(`${at}: the SVG text has characters the PDF report cannot print.`);
    }
  } else {
    e.push(`${at}: "type" must be "chart" or "svg".`);
  }
  return e;
}
