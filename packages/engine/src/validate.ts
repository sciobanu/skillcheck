import { SVG_MAX_LENGTH, figureErrors } from './figure.js';
import type { AssessmentFile } from './types.js';

type Obj = Record<string, unknown>;

const TOP = ['schemaVersion', 'title', 'description', 'isQuiz', 'releaseGrades', 'shuffleQuestions', 'shuffleOptions',
  'totalTimeMinutes', 'totalPoints', 'candidateFields', 'sections', 'hrOnly'];
const SEC = ['id', 'title', 'description', 'timeLimitMinutes', 'pickQuestions', 'questions'];
const QUE = ['id', 'title', 'code', 'type', 'required', 'options', 'correctAnswers', 'points', 'answerExplanation', 'figure'];
const FLD = ['title', 'type', 'required'];
const HR = ['provisionalMinimumTotal', 'minimumSectionPoints', 'requiredCorrectQuestionIds', 'concentrationComparison', 'limitations'];
const CC = ['early', 'late', 'warningDeclinePoints'];

// Printable ranges of the PDF report font, as in assessment-generator-prompt.md (OK_CHARS).
const OK_CHARS: [number, number][] = [[0x20, 0x7e], [0xa0, 0x24f], [0x259, 0x259], [0x2c6, 0x2dd], [0x300, 0x377],
  [0x37a, 0x37f], [0x384, 0x38a], [0x38c, 0x38c], [0x38e, 0x3a1], [0x3a3, 0x3e1], [0x3f0, 0x4ff], [0x1e00, 0x1eff],
  [0x2010, 0x205e], [0x20ac, 0x20ac], [0x2122, 0x2122]];

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const whole = (x: unknown): x is number => Number.isInteger(x);
const txt = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
const printable = (x: string) =>
  [...x].every(c => {
    const n = c.codePointAt(0) ?? 0;
    return c === '\n' || OK_CHARS.some(([a, b]) => a <= n && n <= b);
  });
const unknownKeys = (o: Obj, allowed: string[], at?: string) =>
  Object.keys(o)
    .filter(k => !allowed.includes(k))
    .map(k => (at ? `${at}: unknown key "${k}".` : `Unknown top-level key "${k}".`));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Far above any real assessment; checked first, so a crafted file can't make the checks below slow. */
export const LIMITS = { sections: 50, questions: 500, options: 20, candidateFields: 20, requiredIds: 500, textLength: 5000 };

/** Size limits on the file's shape and every text in it; empty when within them. */
function tooBig(j: Obj): string[] {
  const e: string[] = [];
  let longest = 0;
  let longestSvg = 0;
  const walk = (x: unknown, depth: number, key = ''): void => {
    if (depth > 8) return;
    if (typeof x === 'string') {
      if (key === 'svg') longestSvg = Math.max(longestSvg, x.length);
      else longest = Math.max(longest, x.length);
    } else if (Array.isArray(x)) for (const v of x) walk(v, depth + 1);
    else if (isObj(x)) for (const [k, v] of Object.entries(x)) walk(v, depth + 1, k);
  };
  const secs = Array.isArray(j.sections) ? j.sections : [];
  if (secs.length > LIMITS.sections) e.push(`The file has more than ${LIMITS.sections} sections.`);
  let total = 0;
  for (const s of secs) {
    const qs = isObj(s) && Array.isArray(s.questions) ? s.questions : [];
    total += qs.length;
    for (const q of qs) {
      if (!isObj(q)) continue;
      for (const k of ['options', 'correctAnswers'] as const) {
        const list = q[k];
        if (Array.isArray(list) && list.length > LIMITS.options) {
          e.push(`Question ${typeof q.id === 'string' ? q.id.slice(0, 40) : ''} has more than ${LIMITS.options} options.`);
          break;
        }
      }
    }
  }
  if (total > LIMITS.questions) e.push(`The file has more than ${LIMITS.questions} questions.`);
  if (Array.isArray(j.candidateFields) && j.candidateFields.length > LIMITS.candidateFields)
    e.push(`The file has more than ${LIMITS.candidateFields} candidate fields.`);
  const rq = isObj(j.hrOnly) ? j.hrOnly.requiredCorrectQuestionIds : undefined;
  if (Array.isArray(rq) && rq.length > LIMITS.requiredIds)
    e.push(`hrOnly.requiredCorrectQuestionIds has more than ${LIMITS.requiredIds} entries.`);
  if (e.length) return e.slice(0, 20);
  walk(j, 0);
  if (longest > LIMITS.textLength) e.push(`A text in the file is longer than ${LIMITS.textLength} characters.`);
  if (longestSvg > SVG_MAX_LENGTH) e.push(`An SVG drawing (figure) in the file is longer than ${SVG_MAX_LENGTH} characters.`);
  return e;
}

export function validateAssessment(input: unknown): { ok: true; file: AssessmentFile } | { ok: false; errors: string[] } {
  const errors = check(input);
  return errors.length ? { ok: false, errors } : { ok: true, file: input as AssessmentFile };
}

function check(j: unknown): string[] {
  if (!isObj(j)) return ['The file must contain one JSON object.'];
  const big = tooBig(j);
  if (big.length) return big;
  const e: string[] = [];
  const unprintable = (o: Obj, keys: string[], at: string) => {
    for (const k of keys) {
      const v = o[k];
      if (typeof v === 'string' && !printable(v)) e.push(`${at}: "${k}" has characters the PDF report cannot print.`);
    }
  };

  e.push(...unknownKeys(j, TOP));
  if (!txt(j.title)) e.push('Missing "title".');
  const total = j.totalTimeMinutes;
  if (!(whole(total) && total > 0)) e.push('"totalTimeMinutes" must be a whole number above 0.');
  unprintable(j, ['title', 'description'], 'The file');
  for (const [k, ty] of [['shuffleQuestions', 'boolean'], ['shuffleOptions', 'boolean'], ['isQuiz', 'boolean'],
    ['description', 'string'], ['schemaVersion', 'string'], ['releaseGrades', 'string']] as const) {
    if (k in j && typeof j[k] !== ty) e.push(`"${k}" has the wrong type.`);
  }

  let fields = 'candidateFields' in j ? j.candidateFields : [];
  if (!Array.isArray(fields)) { e.push('"candidateFields" must be a list.'); fields = []; }
  (fields as unknown[]).forEach((f, i) => {
    const at = `candidateFields[${i}]`;
    if (!isObj(f) || !txt(f.title)) { e.push(`${at} needs a title.`); return; }
    e.push(...unknownKeys(f, FLD, at));
    if (('type' in f ? f.type : 'TEXT') !== 'TEXT') e.push(`${at}: "type" must be "TEXT".`);
    if ('required' in f && typeof f.required !== 'boolean') e.push(`${at}: "required" must be true or false.`);
    unprintable(f, ['title'], at);
  });

  let secs = j.sections;
  if (!Array.isArray(secs) || !secs.length) { e.push('"sections" must be a list with at least one section.'); secs = []; }
  const qids = new Set<string>(), sids = new Set<string>(), pooled = new Set<string>();
  const secPts = new Map<string, number>(), pmap = new Map<string, number>();
  let pts = 0, secSum = 0;
  (secs as unknown[]).forEach((s, si) => {
    const at = `Section ${isObj(s) && s.id !== undefined ? String(s.id) : si + 1}`;
    if (!isObj(s)) { e.push(`${at} must be an object.`); return; }
    e.push(...unknownKeys(s, SEC, at));
    if (!txt(s.id)) e.push(`${at}: missing "id".`);
    else {
      if (sids.has(s.id)) e.push(`${at}: the section id is used twice.`);
      sids.add(s.id);
    }
    if (!txt(s.title)) e.push(`${at}: missing "title".`);
    unprintable(s, ['title', 'description'], at);
    if ('timeLimitMinutes' in s) {
      const t = s.timeLimitMinutes;
      if (!(whole(t) && t > 0)) e.push(`${at}: "timeLimitMinutes" must be a whole number above 0.`);
      else secSum += t;
    }
    const qs = s.questions;
    if (!Array.isArray(qs) || !qs.length) { e.push(`${at}: needs at least one question.`); return; }
    let sp = 0;
    const qp: number[] = [], ids: string[] = [];
    (qs as unknown[]).forEach((q, qi) => {
      const qa = `${at}, question ${isObj(q) && q.id !== undefined ? String(q.id) : qi + 1}`;
      if (!isObj(q)) { e.push(`${qa} must be an object.`); return; }
      e.push(...unknownKeys(q, QUE, qa));
      if (!txt(q.id)) e.push(`${qa}: missing "id".`);
      else {
        if (qids.has(q.id)) e.push(`${qa}: the id is used twice.`);
        else if (txt(s.id) && !new RegExp(`^${escapeRe(s.id)}[0-9]+$`).test(q.id))
          e.push(`${qa}: the id must be the section id followed by a number, for example ${s.id}1.`);
        qids.add(q.id);
        ids.push(q.id);
      }
      if (!txt(q.title)) e.push(`${qa}: missing "title".`);
      if (q.type !== 'RADIO' && q.type !== 'CHECKBOX') e.push(`${qa}: "type" must be RADIO or CHECKBOX.`);
      const o = q.options;
      if (!Array.isArray(o) || o.length < 2 || !o.every(txt)) e.push(`${qa}: needs at least two non-empty text "options".`);
      else if (new Set(o).size !== o.length) e.push(`${qa}: two options have the same text.`);
      else {
        const opts = new Set(o as string[]);
        if (!(o as string[]).every(printable)) e.push(`${qa}: an option has characters the PDF report cannot print.`);
        const c = q.correctAnswers;
        if (!Array.isArray(c) || !c.length) e.push(`${qa}: needs "correctAnswers".`);
        else {
          const bad = c.filter(x => !opts.has(x as string));
          if (bad.length) e.push(`${qa}: correct answer “${String(bad[0])}” is not exactly one of the options.`);
          if (new Set(c).size !== c.length) e.push(`${qa}: a correct answer is listed twice.`);
          if (q.type === 'RADIO' && c.length !== 1) e.push(`${qa}: a RADIO question has exactly one correct answer.`);
        }
      }
      const p = q.points;
      if (!(whole(p) && p >= 0)) e.push(`${qa}: "points" must be a whole number of 0 or more.`);
      else { sp += p; qp.push(p); if (txt(q.id)) pmap.set(q.id, p); }
      if ('required' in q && typeof q.required !== 'boolean') e.push(`${qa}: "required" must be true or false.`);
      if ('code' in q && !txt(q.code)) e.push(`${qa}: "code" must be non-empty text.`);
      unprintable(q, ['title', 'code', 'answerExplanation'], qa);
      if ('figure' in q) e.push(...figureErrors(q.figure, qa, printable));
    });
    if ('pickQuestions' in s) {
      const n = s.pickQuestions;
      if (!(whole(n) && n >= 1 && n <= qs.length)) e.push(`${at}: "pickQuestions" must be a whole number from 1 to ${qs.length}.`);
      else if (new Set(qp).size > 1) e.push(`${at}: every question in a section with "pickQuestions" must have the same points.`);
      else if (n < qs.length) { ids.forEach(id => pooled.add(id)); sp = (qp[0] ?? 0) * n; }
    }
    if (txt(s.id)) secPts.set(s.id, sp);
    pts += sp;
  });
  if (num(total) && secSum > total) e.push(`Section time limits add up to ${secSum} min, more than totalTimeMinutes (${total}).`);
  if ('totalPoints' in j && j.totalPoints !== pts) e.push(`"totalPoints" is ${String(j.totalPoints)} but one candidate can score ${pts}.`);

  const h = j.hrOnly;
  if (h === undefined || h === null) return e;
  if (!isObj(h)) { e.push('"hrOnly" must be an object.'); return e; }
  e.push(...unknownKeys(h, HR, 'hrOnly'));
  const m = h.provisionalMinimumTotal;
  if (m != null && !(num(m) && m >= 0 && m <= pts)) e.push(`hrOnly.provisionalMinimumTotal must be between 0 and ${pts}.`);
  if (typeof h.limitations === 'string' && !printable(h.limitations)) e.push('hrOnly.limitations has characters the PDF report cannot print.');
  let msp = h.minimumSectionPoints || {};
  if (!isObj(msp)) { e.push('hrOnly.minimumSectionPoints must be an object.'); msp = {}; }
  for (const [sid, v] of Object.entries(msp as Obj)) {
    const max = secPts.get(sid);
    if (max === undefined) e.push(`hrOnly.minimumSectionPoints: no section "${sid}".`);
    else if (!(num(v) && v >= 0 && v <= max)) e.push(`hrOnly.minimumSectionPoints.${sid} must be between 0 and ${max}.`);
  }
  let rq = h.requiredCorrectQuestionIds || [];
  if (!Array.isArray(rq)) { e.push('hrOnly.requiredCorrectQuestionIds must be a list.'); rq = []; }
  for (const qid of rq as unknown[]) {
    if (typeof qid !== 'string' || !qids.has(qid)) e.push(`hrOnly.requiredCorrectQuestionIds: no question "${String(qid)}".`);
    else if (pooled.has(qid)) e.push(`hrOnly.requiredCorrectQuestionIds: "${qid}" is in a section with "pickQuestions", so a candidate may not get it.`);
  }
  const cc = h.concentrationComparison;
  if (cc === undefined || cc === null) return e;
  if (!isObj(cc)) { e.push('hrOnly.concentrationComparison must be an object.'); return e; }
  const cat = 'hrOnly.concentrationComparison';
  e.push(...unknownKeys(cc, CC, cat));
  const blocks: Record<string, string[]> = {};
  for (const k of ['early', 'late'] as const) {
    const r = cc[k];
    const mm = typeof r === 'string' ? /^([A-Za-z]+)([0-9]+)-([A-Za-z]+)([0-9]+)$/.exec(r) : null;
    if (!mm || mm[1] !== mm[3]) { e.push(`${cat}.${k} must look like "E01-E10".`); continue; }
    const prefix = mm[1] ?? '', lo = Number(mm[2]), hi = Number(mm[4]);
    const hit = [...qids].filter(x => {
      const d = x.startsWith(prefix) ? x.slice(prefix.length) : '';
      return /^[0-9]+$/.test(d) && Number(d) >= lo && Number(d) <= hi;
    });
    if (!hit.length) e.push(`${cat}.${k} matches no question ids.`);
    else if (hit.some(x => pooled.has(x))) e.push(`${cat}.${k} uses questions in a section with "pickQuestions".`);
    else blocks[k] = hit;
  }
  const { early: a, late: b } = blocks;
  if (a && b) {
    const sum = (xs: string[]) => xs.reduce((t, x) => t + (pmap.get(x) ?? 0), 0);
    if (a.some(x => b.includes(x))) e.push(`${cat}: the early and late blocks overlap.`);
    else if (a.length !== b.length) e.push(`${cat}: the early block has ${a.length} questions and the late block ${b.length}; they must be equal.`);
    else if (sum(a) !== sum(b)) e.push(`${cat}: the early and late blocks must be worth the same points.`);
  }
  const w = cc.warningDeclinePoints;
  if (!(num(w) && w > 0 && w <= 100)) e.push(`${cat}.warningDeclinePoints must be a percentage-point drop between 1 and 100.`);
  return e;
}
