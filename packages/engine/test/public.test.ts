import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawAssessment } from '../src/draw.js';
import { publicIntro, publicSection } from '../src/public.js';
import { seededRng } from '../src/rng.js';
import type { AssessmentFile } from '../src/types.js';

const validDir = new URL('./fixtures/valid/', import.meta.url);
const allValidFixtures: AssessmentFile[] = readdirSync(validDir)
  .filter(f => f.endsWith('.json'))
  .map(f => JSON.parse(readFileSync(new URL(f, validDir), 'utf8')) as AssessmentFile);
const dev = JSON.parse(readFileSync(new URL('dev.json', validDir), 'utf8')) as AssessmentFile;

describe('publicSection', () => {
  it('never contains answer keys, points, explanations or hrOnly', () => {
    for (const f of allValidFixtures) {
      const d = drawAssessment(f, seededRng('k'));
      d.sections.forEach((_, i) => {
        const s = JSON.stringify(publicSection(d, i));
        expect(s).not.toMatch(/correctAnswers|answerExplanation|"points"|hrOnly|provisionalMinimumTotal/);
      });
    }
  });

  it('never leaks answer data through the intro either', () => {
    for (const f of allValidFixtures) {
      const s = JSON.stringify(publicIntro(f));
      expect(s).not.toMatch(/correctAnswers|answerExplanation|"points"|hrOnly|provisionalMinimumTotal/);
    }
  });
});

describe('publicIntro', () => {
  it('counts drawn questions', () => expect(publicIntro(dev).sections[0]!.questionCount).toBe(2));
});
