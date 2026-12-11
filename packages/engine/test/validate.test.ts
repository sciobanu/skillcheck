import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateAssessment } from '../src/validate.js';
import { candidateMaxPoints } from '../src/points.js';
import type { AssessmentFile } from '../src/types.js';

const dir = new URL('./fixtures/', import.meta.url);
const load = (f: string): unknown => JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
const list = (d: string) => readdirSync(new URL(`${d}/`, dir)).map(f => `${d}/${f}`);
const validFiles = list('valid');
const invalidFiles = list('invalid');

const errorsOf = (input: unknown): string => {
  const r = validateAssessment(input);
  expect(r.ok).toBe(false);
  return r.ok ? '' : r.errors.join('\n');
};

describe('validateAssessment', () => {
  it('refuses a file beyond the size limits before checking anything else, and fast', () => {
    const base = load('valid/example.json') as Record<string, any>;
    const many = (n: number) => Array.from({ length: n }, (_, i) => `opt ${i}`);
    const opts = many(52_000);
    const huge = structuredClone(base);
    huge.sections[0].questions[0].options = opts;
    huge.sections[0].questions[0].correctAnswers = [...opts].reverse();
    const started = performance.now();
    expect(errorsOf(huge)).toContain('has more than 20 options');
    expect(performance.now() - started).toBeLessThan(100);

    const sections = structuredClone(base);
    sections.sections = Array.from({ length: 51 }, () => structuredClone(base.sections[0]));
    expect(errorsOf(sections)).toContain('more than 50 sections');
    const questions = structuredClone(base);
    questions.sections[0].questions = Array.from({ length: 501 }, () => structuredClone(base.sections[0].questions[0]));
    expect(errorsOf(questions)).toContain('more than 500 questions');
    const fields = structuredClone(base);
    fields.candidateFields = Array.from({ length: 21 }, () => ({ title: 'x' }));
    expect(errorsOf(fields)).toContain('more than 20 candidate fields');
    const long = structuredClone(base);
    long.sections[0].questions[0].title = 'x'.repeat(5001);
    expect(errorsOf(long)).toContain('longer than 5000 characters');
    const required = structuredClone(base);
    required.hrOnly = { requiredCorrectQuestionIds: many(501) };
    expect(errorsOf(required)).toContain('more than 500 entries');
  });

  it.each(validFiles)('accepts %s', f => expect(validateAssessment(load(f)).ok).toBe(true));
  it.each(invalidFiles)('rejects %s', f => expect(validateAssessment(load(f)).ok).toBe(false));

  it('correct answer must match an option exactly', () => {
    expect(errorsOf(load('invalid/answer-trailing-space.json'))).toMatch(/A1.*not .*one of the options/);
  });

  it('rejects a required question inside a pool', () => {
    const e = errorsOf(load('invalid/pooled-required.json'));
    expect(e).toContain('A1');
    expect(e).toContain('pickQuestions');
  });

  it('reports every problem in one pass', () => {
    const e = errorsOf(load('invalid/bad-total-type-chars.json'));
    expect(e).toMatch(/"totalPoints" is 8 but one candidate can score 6/);
    expect(e).toMatch(/"shuffleOptions" has the wrong type/);
    expect(e).toMatch(/question A1: "code" has characters the PDF report cannot print/);
  });

  it('flags unknown keys, unequal pool points, duplicate ids, section times and RADIO answers', () => {
    expect(errorsOf(load('invalid/unknown-key.json'))).toMatch(/Unknown top-level key "timer"/);
    expect(errorsOf(load('invalid/pool-unequal-points.json'))).toMatch(/same points/);
    expect(errorsOf(load('invalid/duplicate-ids.json'))).toMatch(/question A1: the id is used twice/);
    expect(errorsOf(load('invalid/section-time-over-total.json'))).toMatch(
      /add up to 9 min, more than totalTimeMinutes \(8\)/,
    );
    expect(errorsOf(load('invalid/radio-two-answers.json'))).toMatch(
      /question B1: a RADIO question has exactly one correct answer/,
    );
  });

  it('treats null like a wrong type, not like a missing key', () => {
    expect(errorsOf(load('invalid/candidate-fields-null.json'))).toMatch(/"candidateFields" must be a list/);
    const f = load('valid/example.json') as { candidateFields: { type: unknown }[] };
    f.candidateFields[0]!.type = null;
    expect(errorsOf(f)).toMatch(/candidateFields\[0\]: "type" must be "TEXT"/);
  });

  it('checks hrOnly section minimums and concentration ranges', () => {
    expect(errorsOf(load('invalid/minimum-section-over-max.json'))).toMatch(/minimumSectionPoints\.B must be between 0 and 4/);
    expect(errorsOf(load('invalid/concentration-pooled.json'))).toMatch(/concentrationComparison\.early uses questions in a section with "pickQuestions"/);
    expect(errorsOf(load('invalid/concentration-bad-range.json'))).toMatch(/concentrationComparison\.early must look like/);
  });

  it('returns the parsed file when valid', () => {
    const r = validateAssessment(load('valid/example.json'));
    expect(r.ok && r.file.title).toBe('Backend Developer - Screening');
  });

  it('rejects non-objects', () => {
    for (const x of [null, [], 'x', 3]) expect(validateAssessment(x).ok).toBe(false);
  });
});

describe('candidateMaxPoints', () => {
  it('counts only drawn questions in pooled sections', () => {
    expect(candidateMaxPoints(load('valid/example.json') as AssessmentFile)).toBe(6);
    expect(candidateMaxPoints(load('valid/dev.json') as AssessmentFile)).toBe(14);
  });
});
