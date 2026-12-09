import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { candidateMaxPoints } from '../src/points.js';
import { assessmentSummary } from '../src/summary.js';
import type { AssessmentFile } from '../src/types.js';

const load = (f: string): AssessmentFile =>
  JSON.parse(readFileSync(new URL(`./fixtures/valid/${f}`, import.meta.url), 'utf8')) as AssessmentFile;

describe('assessmentSummary', () => {
  it('summarises a pooled file', () => {
    const f = load('example.json');
    expect(assessmentSummary(f)).toMatchObject({
      title: f.title,
      sectionCount: 2,
      questionCount: 2,
      fileQuestionCount: 3,
      points: candidateMaxPoints(f),
      totalTimeMinutes: 8,
      pooled: true,
    });
  });

  it('counts every question when nothing is pooled', () => {
    const f = load('support.json');
    const s = assessmentSummary(f);
    expect(s.pooled).toBe(false);
    expect(s.questionCount).toBe(s.fileQuestionCount);
  });
});
