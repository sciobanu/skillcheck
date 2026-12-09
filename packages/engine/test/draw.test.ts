import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drawAssessment } from '../src/draw.js';
import { seededRng } from '../src/rng.js';
import type { AssessmentFile } from '../src/types.js';

const load = (f: string): AssessmentFile =>
  JSON.parse(readFileSync(new URL(`./fixtures/valid/${f}`, import.meta.url), 'utf8')) as AssessmentFile;
const dev = load('dev.json');
const support = load('support.json');

describe('seededRng', () => {
  it('is deterministic and stays in [0, 1)', () => {
    const a = seededRng('k'), b = seededRng('k');
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it('differs between seeds', () => expect(seededRng('a')()).not.toBe(seededRng('b')()));
});

describe('drawAssessment', () => {
  it('draws pickQuestions questions per pooled section, in file order', () => {
    const d = drawAssessment(dev, seededRng('s1'));
    const order = dev.sections[0]!.questions.map(q => q.id);
    const a = d.sections[0]!.questions.map(q => q.id);
    const idx = a.map(id => order.indexOf(id));
    expect(a).toHaveLength(2);
    expect(idx.every(i => i >= 0)).toBe(true);
    expect(idx).toEqual([...idx].sort((x, y) => x - y));
    expect(new Set(a).size).toBe(2);
  });

  it('is deterministic for a seed', () =>
    expect(drawAssessment(dev, seededRng('x'))).toEqual(drawAssessment(dev, seededRng('x'))));

  it('different seeds give different draws over many tries', () => {
    const draws = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const d = drawAssessment(dev, seededRng(`seed-${i}`));
      draws.add(d.sections[0]!.questions.map(q => q.id).join(','));
    }
    expect(draws.size).toBeGreaterThan(1);
  });

  it('shuffles options but keeps the same set, and correctAnswers unchanged', () => {
    const src = new Map(dev.sections.flatMap(s => s.questions).map(q => [q.id, q]));
    let moved = false;
    for (let i = 0; i < 10; i++) {
      const d = drawAssessment(dev, seededRng(`o-${i}`));
      for (const q of d.sections.flatMap(s => s.questions)) {
        const orig = src.get(q.id)!;
        expect([...q.options].sort()).toEqual([...orig.options].sort());
        expect(q.correctAnswers).toEqual(orig.correctAnswers);
        if (q.options.join('\n') !== orig.options.join('\n')) moved = true;
      }
    }
    expect(moved).toBe(true);
  });

  it('does not shuffle options when shuffleOptions is false', () => {
    const d = drawAssessment(support, seededRng('z'));
    expect(d.sections.map(s => s.questions.map(q => q.options))).toEqual(
      support.sections.map(s => s.questions.map(q => q.options)),
    );
  });

  it('shuffles question order when shuffleQuestions is true', () => {
    const f: AssessmentFile = { ...support, shuffleQuestions: true };
    const orders = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const d = drawAssessment(f, seededRng(`q-${i}`));
      const ids = d.sections[0]!.questions.map(q => q.id);
      expect([...ids].sort()).toEqual(support.sections[0]!.questions.map(q => q.id).sort());
      orders.add(ids.join(','));
    }
    expect(orders.size).toBeGreaterThan(1);
  });

  it('does not mutate its input', () => {
    const c = structuredClone(dev);
    drawAssessment(dev, seededRng('y'));
    expect(dev).toEqual(c);
  });
});
