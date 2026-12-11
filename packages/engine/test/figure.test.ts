import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { publicSection } from '../src/public.js';
import type { AssessmentFile } from '../src/types.js';
import { validateAssessment } from '../src/validate.js';

const figures = new URL('./fixtures-figures/', import.meta.url);
const older = new URL('./fixtures/', import.meta.url);
const list = (base: URL, d: string) => readdirSync(new URL(`${d}/`, base)).map(f => new URL(`${d}/${f}`, base));
const load = (u: URL): unknown => JSON.parse(readFileSync(u, 'utf8'));
const name = (u: URL) => u.pathname.split('/').slice(-2).join('/');

const errorsOf = (u: URL) => {
  const r = validateAssessment(load(u));
  return r.ok ? [] : r.errors;
};

describe('question figures', () => {
  it.each(list(figures, 'valid').map(u => [name(u), u] as const))('accepts %s', (_, u) => {
    expect(errorsOf(u)).toEqual([]);
  });

  it.each(list(figures, 'invalid').map(u => [name(u), u] as const))('refuses %s with a figure error', (_, u) => {
    const errors = errorsOf(u);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.every(e => /\.figure|figure\)/.test(e))).toBe(true);
  });

  it('allows an SVG drawing longer than the general text limit, up to its own', () => {
    const file = load(list(figures, 'valid')[0]!) as AssessmentFile;
    const fig = file.sections[0]!.questions[1]!.figure!;
    if (fig.type !== 'svg') throw new Error('fixture changed');
    fig.svg = fig.svg.replace('</svg>', `${'<rect width="1" height="1"/>'.repeat(400)}</svg>`);
    expect(fig.svg.length).toBeGreaterThan(5000);
    expect(validateAssessment(file).ok).toBe(true);
  });

  it('sends the figure to the candidate, as a copy', () => {
    const file = load(list(figures, 'valid')[0]!) as AssessmentFile;
    const q = publicSection(file, 0).questions;
    expect(q[0]!.figure).toEqual(file.sections[0]!.questions[0]!.figure);
    expect(q[0]!.figure).not.toBe(file.sections[0]!.questions[0]!.figure);
    expect(q[2]).not.toHaveProperty('figure');
  });
});

const hasPython = spawnSync('python3', ['-I', '--version']).status === 0;
const tmp = mkdtempSync(join(tmpdir(), 'skillcheck-figures-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function graphicsChecker(): string {
  const prompt = readFileSync(new URL('../../../assessment-graphics-test-prompt.md', import.meta.url), 'utf8');
  const m = /```python\n([\s\S]*?)\n```/.exec(prompt);
  if (!m?.[1]) throw new Error('no python block in assessment-graphics-test-prompt.md');
  const path = join(tmp, 'checker.py');
  writeFileSync(path, m[1] + '\n');
  return path;
}

describe.skipIf(!hasPython)('engine agrees with the checker in assessment-graphics-test-prompt.md', () => {
  const all = [...list(figures, 'valid'), ...list(figures, 'invalid'), ...list(older, 'valid'), ...list(older, 'invalid')];
  it.each(all.map(u => [name(u), u] as const))('%s', (_, u) => {
    const py = spawnSync('python3', ['-I', graphicsChecker(), fileURLToPath(u)], { encoding: 'utf8' });
    expect(py.stdout.startsWith('COMPATIBLE')).toBe(validateAssessment(load(u)).ok);
  });
});
