import { activitySummary, preformatted, type CheckLevel, type Figure } from "@skillcheck/engine";
import type { jsPDF } from "jspdf";
import boldUrl from "../../../../../fonts/NotoSans-Bold.ttf?url";
import regularUrl from "../../../../../fonts/NotoSans-Regular.ttf?url";
import monoUrl from "../../../../../fonts/NotoSansMono-Regular.ttf?url";
import type { Decision, EvaluationDetail } from "../../api";
import { DEFAULT_BRAND, palette } from "../../theme/palette";
import { dur } from "../take/format";
import { slug } from "../projects/download";
import { svgDataUrl, viewBoxSize } from "../../ui/svgDataUrl";
import { marksKey, pct as share, timelineData } from "./Charts";
import { DECISION_LABEL, RESULT_LABEL, activityText, anyActivity, dt, eventLines, extraTime, percent, type Result } from "./labels";

/** A picture ready for the PDF: a PNG data URL and its size in pixels. */
export type PdfImage = { dataUrl: string; width: number; height: number };

export type PdfBrand = { name: string; color: string; logo: { dataUrl: string; width: number; height: number } | null };
type Rgb = [number, number, number];

const MINUTE = 60_000;

/** Text the Noto fonts can draw; anything else becomes "?". */
const uniTxt = (s: string) =>
  s
    .replace(/→/g, "->")
    .replace(/←/g, "<-")
    .replace(/−/g, "-")
    .replace(/[^\n\x20-\x7e\xa0-ɏəˆ-˝̀-ͯͰ-ϿЀ-ӿḀ-ỿ‐-⁞€™]/g, "?");
/** Text Helvetica can draw (Latin-1), for when the fonts couldn't be loaded. */
const latTxt = (s: string) =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\n\x20-\x7e\xa0-\xff]/g, "?");

const rgb = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** The prototype's `buildPdf`: the evaluation report, A4, in the workspace's brand. */
export function buildEvaluationPdf(
  jspdf: typeof import("jspdf"),
  d: EvaluationDetail,
  brand: PdfBrand,
  fonts: [regular: string, bold: string, mono: string] | null,
  now: number,
  drawings: Map<string, PdfImage> = new Map(),
): jsPDF {
  const g = d.grade;
  if (!g) throw new Error("The attempt is still in progress.");
  const doc = new jspdf.jsPDF({ unit: "mm", format: "a4" });
  const c = d.clock;
  const factor = c.timeFactor || 1;
  const rv = d.review;
  const pct = percent(g.total, g.max);
  const title = d.drawn.title;
  let FAM = "helvetica";
  let MONO = "courier";
  let tx = latTxt;
  if (fonts) {
    doc.addFileToVFS("NS-R.ttf", fonts[0]);
    doc.addFont("NS-R.ttf", "Noto", "normal");
    doc.addFileToVFS("NS-B.ttf", fonts[1]);
    doc.addFont("NS-B.ttf", "Noto", "bold");
    doc.addFileToVFS("NS-M.ttf", fonts[2]);
    doc.addFont("NS-M.ttf", "NotoMono", "normal");
    FAM = "Noto";
    MONO = "NotoMono";
    tx = uniTxt;
  }
  const pal = palette(brand.color || DEFAULT_BRAND);
  const W = 210;
  const M = 18;
  const CW = W - 2 * M;
  const BOT = 297 - 20;
  const C = {
    ink: [31, 31, 31] as Rgb,
    mut: [68, 71, 70] as Rgb,
    pr: rgb(pal.pr[0]),
    ok: [20, 108, 46] as Rgb,
    fail: [179, 38, 30] as Rgb,
    warn: [138, 74, 0] as Rgb,
    fill: rgb(pal.sc[0]),
    line: [196, 199, 197] as Rgb,
    code: [244, 245, 247] as Rgb,
  };
  /** The attempt timeline's fixed colours, as on the evaluation page: green sections, red time away. */
  const TL = {
    sec: [129, 201, 149] as Rgb,
    onSec: [11, 61, 27] as Rgb,
    away: [197, 34, 31] as Rgb,
    clip: [60, 64, 67] as Rgb,
  };
  /** White diagonal stripes over a filled rectangle (the page closed). */
  const stripes = (x: number, top: number, w: number, h: number) => {
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.35);
    for (let k = x - h; k < x + w; k += 1.4) {
      // The line from (k, top + h) to (k + h, top), cut to the rectangle.
      const x0 = Math.max(k, x);
      const x1 = Math.min(k + h, x + w);
      if (x1 <= x0) continue;
      doc.line(x0, top + h - (x0 - k), x1, top + h - (x1 - k));
    }
  };
  const LV: Record<CheckLevel, [Rgb, string]> = { ok: [C.ok, "PASS"], fail: [C.fail, "FAIL"], warn: [C.warn, "WARN"], info: [C.mut, "INFO"] };
  const RC: Record<Result, Rgb> = { ok: C.ok, warn: C.warn, fail: C.fail };
  const DC: Record<Decision, Rgb> = { advance: C.ok, hold: C.warn, reject: C.fail };
  let y = M;

  const font = (sz: number, st = "normal", fam = FAM) => {
    doc.setFont(fam, st);
    doc.setFontSize(sz);
  };
  const col = (x: Rgb) => doc.setTextColor(...x);
  const lh = (sz: number) => sz * 0.3528 * 1.38;
  const ensure = (h: number) => {
    if (y + h > BOT) {
      doc.addPage();
      y = M;
    }
  };
  const lines = (t: string, sz: number, st: string, w: number, fam?: string): string[] => {
    font(sz, st, fam);
    return doc.splitTextToSize(tx(t), w);
  };
  const put = (ls: string[], sz: number, st: string, x: Rgb, left: number, fam?: string) => {
    font(sz, st, fam);
    col(x);
    for (const l of ls) {
      doc.text(l, left, y + sz * 0.3528 * 0.9);
      y += lh(sz);
    }
  };
  const para = (t: string, sz: number, st: string, x: Rgb, gap = 0, left = M, w = CW) => {
    const ls = lines(t, sz, st, w);
    ensure(ls.length * lh(sz));
    put(ls, sz, st, x, left);
    y += gap;
  };
  const head = (t: string) => {
    ensure(22);
    y += 5;
    para(t, 13, "bold", C.ink, 1.5);
    doc.setDrawColor(...C.line);
    doc.setLineWidth(0.3);
    doc.line(M, y, W - M, y);
    y += 4;
  };
  const codeLines = (code: string, w: number): string[] => {
    font(8.5, "normal", MONO);
    return preformatted(code).split("\n").flatMap((l) => (l ? (doc.splitTextToSize(tx(l), w) as string[]) : [""]));
  };
  const codeBlock = (cl: string[], x: number, w: number) => {
    const h = cl.length * lh(8.5) + 3;
    doc.setFillColor(...C.code);
    doc.roundedRect(x, y, w, h, 1.5, 1.5, "F");
    y += 1.5;
    put(cl, 8.5, "normal", C.ink, x + 2.5, MONO);
    y += 1.5;
  };

  // Title band, logo.
  doc.setFillColor(...C.pr);
  doc.rect(0, 0, W, 4, "F");
  y = 14;
  const lg = brand.logo;
  if (lg) {
    try {
      const h = 12;
      const w = Math.min(45, (h * lg.width) / lg.height);
      const format = /^data:image\/(png|jpeg|webp)/i.exec(lg.dataUrl)?.[1]?.toUpperCase() ?? "PNG";
      doc.addImage(lg.dataUrl, format, W - M - w, 10, w, w === 45 ? (45 * lg.height) / lg.width : h);
    } catch {
      // A logo jsPDF can't read is left out.
    }
  }
  const tw0 = lg ? CW - 50 : CW;
  para(`Candidate evaluation · ${brand.name}`, 9, "bold", C.pr, 1, M, tw0);
  para(d.candidate.name, 22, "normal", C.ink, 1, M, tw0);
  para(title, 11, "normal", C.mut, 0.5, M, tw0);
  para(`Project: ${d.project.name}`, 9, "normal", C.mut, 5, M, tw0);

  // Tiles.
  const tiles: [string, string, string, Rgb, number][] = [
    ["Score", `${g.total} / ${g.max}`, `${pct}%`, C.ink, 14],
    [
      "Time spent",
      c.submittedAt === null ? "-" : dur(c.submittedAt - c.startedAt),
      `limit ${dur(d.drawn.totalTimeMinutes * MINUTE * factor)}${factor > 1 ? ` (${extraTime(factor)})` : ""}${c.autoSubmitted ? ", time ran out" : ""}`,
      C.ink,
      14,
    ],
    ["Result", g.result ? RESULT_LABEL[g.result] : "-", "Provisional", g.result ? RC[g.result] : C.ink, 11],
    ["Decision", rv ? DECISION_LABEL[rv.decision] : "Not decided", rv ? dt(rv.decidedAt) : "", rv ? DC[rv.decision] : C.mut, 11],
  ];
  const tw = (CW - 9) / 4;
  tiles.forEach(([l, v, s, x, sz], i) => {
    const left = M + i * (tw + 3);
    doc.setFillColor(...C.fill);
    doc.roundedRect(left, y, tw, 23, 2.5, 2.5, "F");
    font(8, "bold");
    col(C.mut);
    doc.text(l, left + 4, y + 6);
    font(sz, "bold");
    col(x);
    doc.text((doc.splitTextToSize(tx(v), tw - 7) as string[])[0] ?? "", left + 4, y + 13.5);
    font(7.5);
    col(C.mut);
    doc.text((doc.splitTextToSize(tx(s), tw - 7) as string[])[0] ?? "", left + 4, y + 19);
  });
  y += 29;

  const kv = (k: string, v: string) => {
    const ls = lines(v || "-", 10, "normal", CW - 48);
    ensure(ls.length * lh(10) + 1);
    font(9, "bold");
    col(C.mut);
    doc.text(tx(k), M, y + 3.5);
    put(ls, 10, "normal", C.ink, M + 48);
    y += 1;
  };
  for (const f of d.fields) kv(f.title, f.value);
  kv("Submitted", `${dt(c.submittedAt)} (started ${dt(c.startedAt)})`);
  if (rv?.note) kv("Reviewer notes", rv.note);
  y += 2;

  if (g.checks.length) {
    head("Thresholds");
    for (const ch of g.checks) {
      const ls = lines(ch.text, 10, "normal", CW - 16);
      ensure(ls.length * lh(10) + 1.5);
      font(8, "bold");
      col(LV[ch.level][0]);
      doc.text(LV[ch.level][1], M, y + 3.2);
      put(ls, 10, "normal", C.ink, M + 16);
      y += 1.5;
    }
    if (d.drawn.hrOnly?.limitations) para(d.drawn.hrOnly.limitations, 8, "normal", C.mut, 1);
  }

  // Charts: points and time side by side, then the attempt timeline, as on the evaluation page.
  head("Charts");
  const bar = (x: number, top: number, w: number, h: number, rgbFill: Rgb) => {
    if (w <= 0) return;
    doc.setFillColor(...rgbFill);
    const r = Math.min(1, w / 2, h / 2);
    doc.roundedRect(x, top, w, h, r, r, "F");
  };
  /** One text line cut to `w` mm. */
  const fit = (t: string, w: number) => (doc.splitTextToSize(tx(t), w) as string[])[0] ?? "";
  const minimums = d.drawn.hrOnly?.minimumSectionPoints ?? {};
  const hasMin = g.sections.some((s) => minimums[s.id] !== undefined);
  const CHW = (CW - 8) / 2;
  const BARH = 3.2;
  const VALW = 26;
  const capH = 12;
  const pRow = hasMin ? 11.5 : 9;
  const tRow = pRow;
  const caption = (x: number, top: number, t: string, sub: string) => {
    font(9.5, "bold");
    col(C.ink);
    doc.text(tx(t), x, top + 3.4);
    font(7);
    col(C.mut);
    (doc.splitTextToSize(tx(sub), CHW) as string[]).slice(0, 2).forEach((l, i) => doc.text(l, x, top + 7.2 + i * 2.9));
  };
  const rowLabel = (x: number, top: number, t: string, flag: string, flagCol: Rgb) => {
    font(7);
    const fw = flag ? doc.getTextWidth(flag) + 2 : 0;
    font(8);
    col(C.ink);
    doc.text(fit(t, CHW - fw), x, top + 2.9);
    if (flag) {
      font(7, "bold");
      col(flagCol);
      doc.text(flag, x + CHW, top + 2.9, { align: "right" });
    }
  };
  ensure(capH + Math.max(g.sections.length * pRow, d.drawn.sections.length * tRow));
  const ctop = y;
  {
    const x = M;
    const bw = CHW - VALW;
    caption(x, ctop, "Points by section", "Points out of each section's maximum. The line marks a section's minimum.");
    g.sections.forEach((s, i) => {
      const top = ctop + capH + i * pRow;
      const min = minimums[s.id];
      const below = min !== undefined && s.points < min;
      rowLabel(x, top, `${s.id} · ${s.title}`, below ? "below minimum" : "", C.fail);
      const by = top + 4;
      bar(x, by, bw, BARH, C.fill);
      bar(x, by, (bw * share(s.points, s.max)) / 100, BARH, below ? C.fail : C.pr);
      if (min !== undefined) {
        const mx = x + (bw * share(min, s.max)) / 100;
        doc.setDrawColor(...C.ink);
        doc.setLineWidth(0.4);
        doc.line(mx, by - 0.8, mx, by + BARH + 0.8);
        font(6.5);
        col(C.mut);
        const ml = `min ${min}`;
        const lw = doc.getTextWidth(ml);
        doc.text(ml, Math.min(mx + 1, x + bw - lw), by + BARH + 3.2);
      }
      font(8, "bold");
      col(C.ink);
      const pv = `${s.points}`;
      doc.text(pv, x + bw + 3, by + 2.7);
      const pw = doc.getTextWidth(pv);
      font(8);
      col(C.mut);
      doc.text(`/ ${s.max}`, x + bw + 3 + pw + 1, by + 2.7);
    });
  }
  {
    const x = M + CHW + 8;
    const bw = CHW - VALW;
    caption(x, ctop, "Time used of the limit", "The full track is the section's time limit.");
    d.drawn.sections.forEach((s, i) => {
      const top = ctop + capH + i * tRow;
      const used = c.sectionTimes[s.id];
      const limit = s.timeLimitMinutes ? s.timeLimitMinutes * MINUTE * factor : undefined;
      const out = c.timedOut.includes(s.id);
      rowLabel(x, top, `${s.id} · ${s.title}`, out ? "time out" : "", C.warn);
      const by = top + 4;
      bar(x, by, bw, BARH, C.fill);
      if (used !== undefined && limit !== undefined) bar(x, by, (bw * share(used, limit)) / 100, BARH, out ? C.warn : C.pr);
      font(8);
      col(C.ink);
      const uv = used === undefined ? "-" : dur(used);
      doc.text(uv, x + bw + 3, by + 2.7);
      if (limit !== undefined) {
        const uw = doc.getTextWidth(uv);
        col(C.mut);
        doc.text(`of ${dur(limit)}`, x + bw + 3 + uw + 1, by + 2.7);
      }
    });
  }
  y = ctop + capH + Math.max(g.sections.length * pRow, d.drawn.sections.length * tRow) + 3;

  // Activity during the assessment, as on the evaluation page. The timeline colours are fixed, whatever the brand.
  const act = activitySummary(d.events, c.submittedAt ?? c.startedAt);
  // The heading, the summary and the timeline start on the same page.
  ensure(timelineData(d) ? 75 : 30);
  head("Activity during the assessment");
  para(anyActivity(act) ? `The candidate ${activityText(act)}.` : "The candidate stayed on the page the whole time.", 10, "normal", C.ink, 1.5);
  const late = d.offlineLateAnswers ?? 0;
  if (late > 0) {
    para(
      `${late === 1 ? "1 answer was" : `${late} answers were`} received after time, allowed because the candidate's page reported a lost connection.`,
      9,
      "normal",
      C.mut,
      1.5,
    );
  }
  const tl = timelineData(d);
  if (tl) {
    const { segs, away, closed, marks, total, ticks } = tl;
    const X = (t: number) => M + (CW * share(t, total)) / 100;
    const TLH = 7;
    const ROW = 3.2;
    const TAG = 4.2;
    // Labels above (time away, closed) and tags below (copy, paste) move to a second row when they would collide.
    const rowsOf = <T,>(items: T[], text: (i: T) => string, centre: (i: T) => number, pad: number) => {
      let prev: { left: number; w: number; row: number } | null = null;
      return items.map((i) => {
        const t = text(i);
        const w = doc.getTextWidth(t) + pad;
        const left = Math.min(Math.max(centre(i) - w / 2, M), W - M - w);
        const row: number = prev && prev.row === 0 && left < prev.left + prev.w + 1.5 ? 1 : 0;
        prev = { left, w, row };
        return { i, t, w, left, row };
      });
    };
    const periods = [...away.map((p) => ({ ...p, closed: false })), ...closed.map((p) => ({ ...p, closed: true }))].sort(
      (a, b) => a.from - b.from,
    );
    font(7, "bold");
    const tops = rowsOf(periods, (p) => `${p.closed ? "closed" : "away"} ${dur(p.to - p.from)}`, (p) => X((p.from + p.to) / 2), 0);
    font(6.5, "bold");
    const bottoms = rowsOf(marks, (m) => m.k, (m) => X(m.t), 2.4);
    const upRows = tops.length ? 1 + Math.max(...tops.map((l) => l.row)) : 0;
    const downRows = bottoms.length ? 1 + Math.max(...bottoms.map((l) => l.row)) : 0;
    const names = d.drawn.sections;
    const nameRows = Math.ceil(names.length / 2);
    ensure(3 + upRows * ROW + TLH + 2 + downRows * TAG + 6.5 + 6 + 3 + Math.min(nameRows, 4) * lh(8.5));
    y += 3 + upRows * ROW;
    const by = y;

    // Sections: letters on green, a white gap between them.
    for (const s of segs) {
      const sx = X(s.from);
      const sw = X(s.to) - sx;
      bar(sx, by, sw, TLH, TL.sec);
      if (s.from > 0) {
        doc.setDrawColor(255, 255, 255);
        doc.setLineWidth(0.5);
        doc.line(sx, by, sx, by + TLH);
      }
      if (sw > 3) {
        font(7.5, "bold");
        col(TL.onSec);
        doc.text(tx(s.id), sx + sw / 2, by + TLH / 2 + 1.2, { align: "center" });
      }
    }
    // Time away (red) and closed (red with white stripes), taller than the bar, with a white edge.
    for (const l of tops) {
      const p = l.i;
      const ax = X(p.from);
      const aw = Math.max(X(p.to) - ax, 0.8);
      doc.setFillColor(255, 255, 255);
      doc.rect(ax - 0.4, by - 1.2, aw + 0.8, TLH + 2.4, "F");
      doc.setFillColor(...TL.away);
      doc.rect(ax, by - 0.8, aw, TLH + 1.6, "F");
      if (p.closed) stripes(ax, by - 0.8, aw, TLH + 1.6);
      font(7, "bold");
      col(TL.away);
      doc.text(l.t, l.left, by - 1.8 - l.row * ROW);
    }
    // Copy and paste: a dark line through the bar and a tag under it.
    for (const l of bottoms) {
      const mx = X(l.i.t);
      doc.setDrawColor(...TL.clip);
      doc.setLineWidth(0.5);
      doc.line(mx, by - 0.6, mx, by + TLH + 1.6 + l.row * TAG);
      const ty = by + TLH + 1.6 + l.row * TAG;
      doc.setFillColor(...TL.clip);
      doc.roundedRect(l.left, ty, l.w, 3.4, 0.6, 0.6, "F");
      font(6.5, "bold");
      doc.setTextColor(255, 255, 255);
      doc.text(l.t, l.left + 1.2, ty + 2.5);
    }
    y = by + TLH + (downRows ? 1.6 + downRows * TAG : 0);
    font(6.5);
    col(C.mut);
    doc.setDrawColor(...C.line);
    doc.setLineWidth(0.2);
    for (const t of ticks) {
      const tx0 = X(t);
      doc.line(tx0, y, tx0, y + 1.2);
      const lbl = dur(t);
      const lw = doc.getTextWidth(lbl);
      doc.text(lbl, Math.min(Math.max(tx0 - lw / 2, M), W - M - lw), y + 3.8);
    }
    y += 6.5;

    // Keys, only for what happened.
    let lx = M;
    const key = (t: string, draw: (x: number) => void) => {
      draw(lx);
      font(7.5);
      col(C.mut);
      doc.text(t, lx + 4.5, y + 2.5);
      lx += 4.5 + doc.getTextWidth(t) + 6;
    };
    key("Section in progress", (x) => {
      doc.setFillColor(...TL.sec);
      doc.rect(x, y + 0.2, 3, 2.6, "F");
    });
    if (away.length) {
      key("Away from the page", (x) => {
        doc.setFillColor(...TL.away);
        doc.rect(x, y + 0.2, 3, 2.6, "F");
      });
    }
    if (closed.length) {
      key("Page closed", (x) => {
        doc.setFillColor(...TL.away);
        doc.rect(x, y + 0.2, 3, 2.6, "F");
        stripes(x, y + 0.2, 3, 2.6);
      });
    }
    if (marks.length) {
      key(marksKey(marks), (x) => {
        doc.setFillColor(...TL.clip);
        doc.rect(x + 1, y + 0.2, 0.8, 2.6, "F");
      });
    }
    y += 6;

    // The section names, two columns, letters as on the bar.
    doc.setDrawColor(...C.line);
    doc.setLineWidth(0.2);
    doc.line(M, y, W - M, y);
    y += 2.5;
    const colW = CW / 2;
    for (let r = 0; r < nameRows; r++) {
      ensure(lh(8.5) + 0.5);
      for (let k = 0; k < 2; k++) {
        const s = names[r * 2 + k];
        if (!s) continue;
        const x = M + k * colW;
        doc.setFillColor(...TL.sec);
        doc.roundedRect(x, y + 0.1, 3.6, 3.6, 0.6, 0.6, "F");
        font(7, "bold");
        col(TL.onSec);
        doc.text(tx(s.id), x + 1.8, y + 2.7, { align: "center" });
        font(8.5);
        col(C.ink);
        doc.text(fit(s.title, colW - 8), x + 5.5, y + 2.9);
      }
      y += lh(8.5) + 0.5;
    }
  }

  // The events, as listed on the page; closing and reopening in red.
  const evs = eventLines(d);
  if (evs.length) {
    y += 2;
    doc.setDrawColor(...C.line);
    doc.setLineWidth(0.2);
    doc.line(M, y, W - M, y);
    y += 2.5;
    for (const l of evs) {
      ensure(lh(8.5));
      font(8.5);
      col(C.mut);
      doc.text(l.at, M, y + 2.9);
      font(8.5, l.incident ? "bold" : "normal");
      col(l.incident ? TL.away : C.ink);
      const label = tx(l.label);
      doc.text(label, M + 14, y + 2.9);
      const lw = doc.getTextWidth(label);
      font(8.5);
      col(C.ink);
      doc.text(fit(l.rest, CW - 14 - lw), M + 14 + lw, y + 2.9);
      y += lh(8.5);
    }
  }
  y += 2;
  para(
    "Candidates are told this is recorded. It is what the candidate's browser reported, so treat it as an indication, not proof. Leaving can have innocent reasons, such as a notification or a dropped connection: ask before drawing conclusions.",
    8,
    "normal",
    C.mut,
  );

  head("Sections");
  const cols: [string, number, "left" | "right"][] = [
    ["Section", M, "left"],
    ["Points", M + 112, "right"],
    ["Correct", M + 134, "right"],
    ["Time used", M + 156, "right"],
    ["Limit", W - M, "right"],
  ];
  font(8.5, "bold");
  col(C.mut);
  for (const [t, x, align] of cols) doc.text(t, x, y + 3, { align });
  y += 5;
  doc.setDrawColor(...C.line);
  doc.line(M, y, W - M, y);
  y += 1.5;
  const byId = new Map(d.drawn.sections.map((s) => [s.id, s]));
  let anyOut = false;
  for (const s of g.sections) {
    const ls = lines(`${s.id} - ${s.title}`, 9.5, "normal", 84);
    const h = ls.length * lh(9.5) + 2;
    ensure(h + 1);
    const limitMin = byId.get(s.id)?.timeLimitMinutes;
    const lim = limitMin ? limitMin * MINUTE * factor : 0;
    const time = c.sectionTimes[s.id];
    const out = c.timedOut.includes(s.id);
    if (out) anyOut = true;
    font(9.5);
    col(C.ink);
    ls.forEach((l, i) => doc.text(l, M, y + 3.6 + i * lh(9.5)));
    const cells: [string, number][] = [
      [`${s.points} / ${s.max}`, M + 112],
      [`${s.questions.filter((q) => q.correct).length} of ${s.questions.length}`, M + 134],
      [(time !== undefined ? dur(time) : "-") + (out ? " *" : ""), M + 156],
      [lim ? dur(lim) : "-", W - M],
    ];
    for (const [t, x] of cells) {
      col(t.endsWith("*") ? C.warn : C.ink);
      doc.text(t, x, y + 3.6, { align: "right" });
    }
    y += h;
    doc.setDrawColor(...C.line);
    doc.line(M, y, W - M, y);
    y += 1.5;
  }
  if (anyOut) para("* the section time ran out", 8, "normal", C.warn);

  head("Answers");
  for (const s of g.sections) {
    const questions = new Map(byId.get(s.id)?.questions.map((q) => [q.id, q]));
    ensure(16);
    font(11, "bold");
    col(C.ink);
    doc.text(tx(`${s.id} - ${s.title}`), M, y + 4);
    font(9, "bold");
    col(C.mut);
    doc.text(`${s.points} / ${s.max} pts`, W - M, y + 4, { align: "right" });
    y += 8;
    for (const r of s.questions) {
      const q = questions.get(r.id);
      const w = CW - 5;
      const st: [string, Rgb] = r.correct ? ["Correct", C.ok] : r.given.length ? ["Incorrect", C.fail] : ["Not answered", C.fail];
      const tl = q ? lines(q.title, 9.5, "normal", w) : [];
      const cl = q?.code ? codeLines(q.code, w - 5) : [];
      const fl = q?.figure ? lines(figureText(q.figure), 8.5, "normal", w) : [];
      // A drawing as a picture, at most the text width and 90 mm high, keeping its proportions.
      const pic = drawings.get(r.id);
      const picW = pic ? Math.min(w, (90 * pic.width) / pic.height) : 0;
      const picH = pic ? (picW * pic.height) / pic.width : 0;
      const al = lines(`Answer: ${r.given.length ? r.given.join("; ") : "no answer"}`, 9, "normal", w);
      const kl = r.correct || !q ? [] : lines(`Correct: ${q.correctAnswers.join("; ")}`, 9, "normal", w);
      const el = q?.answerExplanation ? lines(q.answerExplanation, 8, "normal", w) : [];
      const time = d.qtimes[r.id];
      const meta = [d.flags.includes(r.id) ? "flagged" : "", time !== undefined ? `time on question ${dur(time)}` : ""]
        .filter(Boolean)
        .join(" · ");
      const h =
        5 +
        tl.length * lh(9.5) +
        (cl.length ? cl.length * lh(8.5) + 4 : 0) +
        fl.length * lh(8.5) +
        (pic ? picH + 3 : 0) +
        al.length * lh(9) +
        kl.length * lh(9) +
        el.length * lh(8) +
        1.5;
      ensure(Math.min(h + 3, BOT - M));
      const top = y;
      font(8.5, "bold");
      col(C.mut);
      doc.text(tx(r.id), M + 5, y + 3.2);
      const ix = M + 5 + doc.getTextWidth(tx(r.id)) + 3;
      col(st[1]);
      doc.text(st[0], ix, y + 3.2);
      if (meta) {
        const mx = ix + doc.getTextWidth(st[0]) + 3;
        font(7.5);
        col(C.mut);
        doc.text(tx(meta), mx, y + 3.2);
      }
      font(8.5);
      col(C.mut);
      doc.text(`${r.points} / ${r.max} pts`, W - M, y + 3.2, { align: "right" });
      y += 5;
      put(tl, 9.5, "normal", C.ink, M + 5);
      if (cl.length) codeBlock(cl, M + 5, w);
      if (pic) {
        try {
          doc.addImage(pic.dataUrl, "PNG", M + 5, y + 1, picW, picH);
          doc.setDrawColor(...C.line);
          doc.setLineWidth(0.2);
          doc.rect(M + 5, y + 1, picW, picH);
          y += picH + 3;
        } catch {
          // A picture the PDF can't take is left out; its description below still shows.
        }
      }
      put(fl, 8.5, "normal", C.mut, M + 5);
      put(al, 9, "normal", r.correct ? C.ok : C.fail, M + 5);
      put(kl, 9, "normal", C.ok, M + 5);
      put(el, 8, "normal", C.mut, M + 5);
      doc.setFillColor(...st[1]);
      if (doc.getCurrentPageInfo().pageNumber === doc.getNumberOfPages() && y > top) doc.rect(M, top, 1.2, y - top, "F");
      y += 3.5;
    }
  }

  const n = doc.getNumberOfPages();
  const gen = `Generated ${dt(now)}. Provisional result: review the answers before deciding.`;
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    font(7.5);
    col(C.mut);
    doc.text(tx(`${d.candidate.name} - ${title}`).slice(0, 90), M, 297 - 12);
    doc.text(`Page ${i} of ${n}`, W - M, 297 - 12, { align: "right" });
    doc.text(tx(gen), M, 297 - 8);
  }
  return doc;
}

const base64 = (buf: ArrayBuffer): string => {
  let s = "";
  const u8 = new Uint8Array(buf);
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};

/** The three Noto fonts as base64, or null when one can't be fetched (the PDF then uses Helvetica). */
const loadFonts = (): Promise<[string, string, string] | null> =>
  Promise.all(
    [regularUrl, boldUrl, monoUrl].map(async (url) => {
      const r = await fetch(url);
      if (!r.ok) throw new Error(String(r.status));
      return base64(await r.arrayBuffer());
    }),
  )
    .then((f) => f as [string, string, string])
    .catch(() => null);

/** The workspace logo as a data URL with its size, or null when it can't be loaded (the PDF is made without it). */
export async function loadLogo(url: string): Promise<PdfBrand["logo"]> {
  try {
    const r = await fetch(url);
    if (!r.ok) return null;
    const blob = await r.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    return { dataUrl, width: img.naturalWidth, height: img.naturalHeight };
  } catch {
    return null;
  }
}

/** jsPDF, loaded on first use. */
export const loadJsPdf = (): Promise<typeof import("jspdf")> => import("jspdf");

/** Builds the report with jsPDF and saves `{candidate}-{project}-evaluation.pdf`. */
export async function downloadEvaluationPdf(jspdf: typeof import("jspdf"), d: EvaluationDetail, brand: PdfBrand): Promise<void> {
  const [fonts, drawings] = await Promise.all([loadFonts(), loadDrawings(d)]);
  const doc = buildEvaluationPdf(jspdf, d, brand, fonts, Date.now(), drawings);
  doc.save(`${slug(d.candidate.name) || "candidate"}-${slug(d.project.name)}-evaluation.pdf`);
}

/** A figure as one line of text for the report: the drawing's description, or the chart's numbers. */
export function figureText(f: Figure): string {
  if (f.type === "svg") return `Figure: ${f.alt}`;
  const unit = f.unit ? ` ${f.unit}` : "";
  const rows = f.series.map((s) => `${s.name}: ${f.labels.map((l, i) => `${l} ${s.values[i]}${unit}`).join(", ")}`);
  return `Chart: ${f.title}. ${rows.join(". ")}.`;
}

/** Every SVG drawing in the attempt as a PNG on white, by question id. A drawing that can't be drawn is left out. */
export async function loadDrawings(d: EvaluationDetail): Promise<Map<string, PdfImage>> {
  const out = new Map<string, PdfImage>();
  const qs = d.drawn.sections.flatMap((s) => s.questions);
  await Promise.all(
    qs.map(async (q) => {
      if (q.figure?.type !== "svg") return;
      const png = await svgToPng(q.figure.svg);
      if (png) out.set(q.id, png);
    }),
  );
  return out;
}

/** Draws an SVG on a white canvas 1200 px wide (sharp in print) and returns it as a PNG, or null on failure. */
async function svgToPng(svg: string): Promise<PdfImage | null> {
  try {
    const img = new Image();
    img.src = svgDataUrl(svg);
    await img.decode();
    const size = viewBoxSize(svg) ?? { width: img.naturalWidth, height: img.naturalHeight };
    if (!size.width || !size.height) return null;
    // 1200 px wide, at most 3600 px high (a very tall drawing is narrower), never 0: a browser can't draw a canvas
    // beyond its limits and returns an empty picture, which would stop the whole report.
    let width = 1200;
    let height = Math.round((width * size.height) / size.width);
    if (height > 3600) {
      width = Math.round((3600 * size.width) / size.height);
      height = 3600;
    }
    width = Math.max(1, width);
    height = Math.max(1, height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    return dataUrl.startsWith("data:image/png;base64,") && dataUrl.length > 100 ? { dataUrl, width, height } : null;
  } catch {
    return null;
  }
}
