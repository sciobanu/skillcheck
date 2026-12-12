import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { validateAssessment } from '../src/validate.js';

const fixtures = new URL('./fixtures/', import.meta.url);
const files = ['valid', 'invalid'].flatMap(d => readdirSync(new URL(`${d}/`, fixtures)).map(f => `${d}/${f}`));
// Files with a question `figure` (chart or drawing): the main prompt's checker knows them too.
const figureFixtures = new URL('./fixtures-figures/', import.meta.url);
const figureFiles = ['valid', 'invalid'].flatMap(d => readdirSync(new URL(`${d}/`, figureFixtures)).map(f => `${d}/${f}`));
const templates = new URL('../../../apps/api/src/projects/templates/', import.meta.url);
const templateFiles = readdirSync(templates).filter(f => f.endsWith('.json'));

const hasPython = spawnSync('python3', ['-I', '--version']).status === 0;
if (!hasPython) {
  // A green CI run must mean the checker really ran, so a missing interpreter is a failure there.
  if (process.env.CI) throw new Error('python3 not found on PATH: the checker conformance tests cannot run in CI');
  console.warn('python3 not found on PATH: skipping the checker conformance tests');
}

const tmp = mkdtempSync(join(tmpdir(), 'skillcheck-checker-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function extractChecker(): string {
  const prompt = readFileSync(new URL('../../../assessment-generator-prompt.md', import.meta.url), 'utf8');
  const m = /```python\n([\s\S]*?)\n```/.exec(prompt);
  if (!m?.[1]) throw new Error('no python block in assessment-generator-prompt.md');
  const path = join(tmp, 'checker.py');
  writeFileSync(path, m[1] + '\n');
  return path;
}

describe.skipIf(!hasPython)('engine agrees with the Python checker in assessment-generator-prompt.md', () => {
  it.each(files)('%s', f => {
    const checker = extractChecker();
    const fixture = new URL(f, fixtures);
    const py = spawnSync('python3', ['-I', checker, fileURLToPath(fixture)], { encoding: 'utf8' });
    const ts = validateAssessment(JSON.parse(readFileSync(fixture, 'utf8')));
    expect(py.stdout.startsWith('COMPATIBLE')).toBe(ts.ok);
  });

  it.each(figureFiles)('figures/%s', f => {
    const fixture = new URL(f, figureFixtures);
    const py = spawnSync('python3', ['-I', extractChecker(), fileURLToPath(fixture)], { encoding: 'utf8' });
    const ts = validateAssessment(JSON.parse(readFileSync(fixture, 'utf8')));
    expect(py.stdout.startsWith('COMPATIBLE')).toBe(ts.ok);
  });

  it.each(templateFiles)('template %s is valid for both', f => {
    const checker = extractChecker();
    const file = new URL(f, templates);
    const py = spawnSync('python3', ['-I', checker, fileURLToPath(file)], { encoding: 'utf8' });
    const ts = validateAssessment(JSON.parse(readFileSync(file, 'utf8')));
    expect(py.stdout).toBe('COMPATIBLE\n');
    expect(ts.ok ? [] : ts.errors).toEqual([]);
  });
});
