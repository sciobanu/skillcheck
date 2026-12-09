import type { AssessmentFile } from './types.js';

export type CheckLevel = 'ok' | 'warn' | 'fail' | 'info';
export interface Check { level: CheckLevel; text: string }
export interface QuestionResult { id: string; given: string[]; correct: boolean; points: number; max: number }
export interface SectionResult { id: string; title: string; points: number; max: number; questions: QuestionResult[] }
export interface GradeResult {
  total: number;
  max: number;
  sections: SectionResult[];
  checks: Check[];
  result: 'ok' | 'warn' | 'fail' | null;
}

const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));

/** Question ids of the drawn set that fall in a range such as "E01-E10" (same letter prefix, numeric order). */
function rangeIds(ids: string[], range: string): string[] {
  const [x, y] = range.split('-').map((s) => s.trim());
  if (!x || !y) return [];
  const prefix = (s: string) => s.replace(/\d+$/, '');
  const cmp = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
  return ids.filter((id) => prefix(id) === prefix(x) && cmp(id, x) >= 0 && cmp(id, y) <= 0);
}

/** Grade answers against the questions the candidate was given (the drawn file). Exact set match, no partial credit. */
export function gradeAttempt(drawn: AssessmentFile, answers: Record<string, string[]>): GradeResult {
  const byId = new Map<string, QuestionResult>();
  const sections: SectionResult[] = drawn.sections.map((s) => {
    const questions = s.questions.map((q): QuestionResult => {
      const given = answers[q.id] ?? [];
      const correct = given.length > 0 && sameSet(given, q.correctAnswers);
      const r = { id: q.id, given, correct, points: correct ? q.points : 0, max: q.points };
      byId.set(q.id, r);
      return r;
    });
    return {
      id: s.id,
      title: s.title,
      points: questions.reduce((t, q) => t + q.points, 0),
      max: questions.reduce((t, q) => t + q.max, 0),
      questions,
    };
  });
  const total = sections.reduce((t, s) => t + s.points, 0);
  const max = sections.reduce((t, s) => t + s.max, 0);

  const h = drawn.hrOnly ?? {};
  const checks: Check[] = [];
  if (h.provisionalMinimumTotal != null) {
    checks.push({
      level: total >= h.provisionalMinimumTotal ? 'ok' : 'fail',
      text: `Total ${total} points, minimum ${h.provisionalMinimumTotal}`,
    });
  }
  for (const [id, min] of Object.entries(h.minimumSectionPoints ?? {})) {
    const s = sections.find((x) => x.id === id);
    if (s) {
      checks.push({
        level: s.points >= min ? 'ok' : 'fail',
        text: `Section ${id} · ${s.title}: ${s.points} points, minimum ${min}`,
      });
    }
  }
  for (const id of h.requiredCorrectQuestionIds ?? []) {
    const r = byId.get(id);
    checks.push(
      r
        ? { level: r.correct ? 'ok' : 'fail', text: `Question ${id} must be correct: ${r.correct ? 'correct' : 'not correct'}` }
        : { level: 'info', text: `Question ${id} was not in this candidate's set of questions` },
    );
  }
  const c = h.concentrationComparison;
  if (c) {
    const allIds = drawn.sections.flatMap((s) => s.questions.map((q) => q.id));
    const early = rangeIds(allIds, c.early);
    const late = rangeIds(allIds, c.late);
    if (early.length && late.length) {
      const pct = (ids: string[]): number => {
        let p = 0, m = 0;
        for (const id of ids) {
          const r = byId.get(id);
          if (r) { p += r.points; m += r.max; }
        }
        return m ? Math.round((p / m) * 100) : 0;
      };
      const e = pct(early), l = pct(late), drop = e - l, limit = c.warningDeclinePoints;
      checks.push({
        level: drop >= limit ? 'warn' : 'ok',
        text: `Concentration: ${c.early} ${e}% vs ${c.late} ${l}% (${drop > 0 ? `drop of ${drop}` : 'no drop'}; warning at ${limit} percentage points)`,
      });
    }
  }
  const result = !checks.length ? null
    : checks.some((x) => x.level === 'fail') ? 'fail'
    : checks.some((x) => x.level === 'warn') ? 'warn'
    : 'ok';
  return { total, max, sections, checks, result };
}
