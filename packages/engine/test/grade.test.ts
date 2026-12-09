import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawAssessment } from '../src/draw.js';
import { gradeAttempt } from '../src/grade.js';
import { seededRng } from '../src/rng.js';
import type { AssessmentFile, Question } from '../src/types.js';

const load = (f: string): AssessmentFile =>
  JSON.parse(readFileSync(new URL(`./fixtures/valid/${f}`, import.meta.url), 'utf8')) as AssessmentFile;
const support = load('support.json');
const dev = load('dev.json');

const B1 = "Check the account's payment history to confirm the duplicate";
const B3 = 'Send a short update before 3 PM with a new time';
const james = {
  A1: ['Different'], A2: ['Same'], A3: ['Same'], B1: [B1],
  B2: ['A threat of legal action'], B3: [B3],
};
const priya = {
  A1: ['Different'], A2: ['Same'], A3: ['Different - second field'], B1: [B1],
  B2: ['A threat of legal action', 'A report of a possible data breach'], B3: [B3],
};

describe('gradeAttempt', () => {
  it('scores James 12/18, below thresholds', () => {
    const g = gradeAttempt(support, james);
    expect([g.total, g.max, g.result]).toEqual([12, 18, 'fail']);
    expect(g.sections.map((s) => [s.id, s.points, s.max])).toEqual([['A', 4, 6], ['B', 8, 12]]);
    expect(g.checks).toEqual([
      { level: 'fail', text: 'Total 12 points, minimum 14' },
      { level: 'ok', text: `Section B · ${support.sections[1]!.title}: 8 points, minimum 8` },
      { level: 'fail', text: 'Question B2 must be correct: not correct' },
    ]);
  });

  it('scores Priya 18/18, meets thresholds', () => {
    const g = gradeAttempt(support, priya);
    expect([g.total, g.max, g.result]).toEqual([18, 18, 'ok']);
    expect(g.checks.map((c) => c.level)).toEqual(['ok', 'ok', 'ok']);
    expect(g.checks[0]!.text).toBe('Total 18 points, minimum 14');
    expect(g.checks[2]!.text).toBe('Question B2 must be correct: correct');
  });

  it('CHECKBOX needs the exact set', () => {
    const one = gradeAttempt(support, { B2: ['A threat of legal action'] }).sections[1]!.questions[1]!;
    expect(one).toEqual({ id: 'B2', given: ['A threat of legal action'], correct: false, points: 0, max: 4 });
    const reordered = gradeAttempt(support, {
      B2: ['A report of a possible data breach', 'A threat of legal action'],
    }).sections[1]!.questions[1]!;
    expect([reordered.correct, reordered.points]).toEqual([true, 4]);
    const extra = gradeAttempt(support, {
      B2: ['A report of a possible data breach', 'A threat of legal action', 'Something else'],
    }).sections[1]!.questions[1]!;
    expect([extra.correct, extra.points]).toEqual([false, 0]);
  });

  it('no answer scores 0', () => {
    const g = gradeAttempt(support, {});
    expect([g.total, g.max]).toEqual([0, 18]);
    expect(g.sections[0]!.questions[0]).toEqual({ id: 'A1', given: [], correct: false, points: 0, max: 2 });
    expect(gradeAttempt(support, { A1: [] }).sections[0]!.questions[0]!.correct).toBe(false);
  });

  it('pooled max counts only drawn questions', () => {
    const drawn = drawAssessment(dev, seededRng('x'));
    const g = gradeAttempt(drawn, {});
    expect(g.max).toBe(14);
    expect(g.sections[0]!.questions).toHaveLength(2);
  });

  it('does not mutate its inputs', () => {
    const answers = structuredClone(james);
    const file = structuredClone(support);
    gradeAttempt(file, answers);
    expect(answers).toEqual(james);
    expect(file).toEqual(support);
  });

  it('reports an info check when a required question was not drawn', () => {
    const f: AssessmentFile = { ...dev, hrOnly: { requiredCorrectQuestionIds: ['Z9'] } };
    const g = gradeAttempt(f, {});
    expect(g.checks).toEqual([{ level: 'info', text: "Question Z9 was not in this candidate's set of questions" }]);
    expect(g.result).toBe('ok');
  });

  it('has no result when there are no checks', () => {
    const { hrOnly: _h, ...rest } = support;
    expect(gradeAttempt(rest, priya).result).toBeNull();
  });
});

describe('concentration check', () => {
  const q = (n: number): Question => ({
    id: `C${n}`, title: `Q${n}`, type: 'RADIO', options: ['a', 'b'], correctAnswers: ['b'], points: 1,
  });
  const file = (limit: number): AssessmentFile => ({
    title: 't',
    totalTimeMinutes: 10,
    sections: [{ id: 'C', title: 'Focus', questions: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(q) }],
    hrOnly: { concentrationComparison: { early: 'C1-C5', late: 'C6-C10', warningDeclinePoints: limit } },
  });
  // early block 5/5 = 100 %, late block 4/5 = 80 %
  const answers = Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`C${n}`, ['b']]).concat([['C10', ['a']]]),
  );

  it('warns at the threshold', () => {
    const g = gradeAttempt(file(20), answers);
    expect(g.checks).toEqual([
      { level: 'warn', text: 'Concentration: C1-C5 100% vs C6-C10 80% (drop of 20; warning at 20 percentage points)' },
    ]);
    expect(g.result).toBe('warn');
  });

  it('is ok below the threshold', () => {
    const g = gradeAttempt(file(21), answers);
    expect(g.checks[0]!.level).toBe('ok');
    expect(g.result).toBe('ok');
  });

  it('reports no drop when late is not lower', () => {
    const g = gradeAttempt(file(20), Object.fromEntries([...Array(10).keys()].map((i) => [`C${i + 1}`, ['b']])));
    expect(g.checks[0]).toEqual({
      level: 'ok',
      text: 'Concentration: C1-C5 100% vs C6-C10 100% (no drop; warning at 20 percentage points)',
    });
  });

  it('fail outranks warn', () => {
    const f = file(20);
    f.hrOnly = { ...f.hrOnly, provisionalMinimumTotal: 10 };
    expect(gradeAttempt(f, answers).result).toBe('fail');
  });
});
