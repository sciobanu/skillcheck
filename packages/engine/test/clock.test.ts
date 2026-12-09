import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { acceptsAnswer, advanceByClock, deadlines, nextSection, startClock, submit } from '../src/clock.js';
import { OFFLINE_GRACE_MS, ONLINE_GRACE_MS } from '../src/constants.js';
import type { AssessmentFile } from '../src/types.js';

const f = JSON.parse(
  readFileSync(new URL('./fixtures/valid/support.json', import.meta.url), 'utf8'),
) as AssessmentFile;
const t0 = 1_000_000;
const MIN = 60_000;

describe('clock', () => {
  it('computes deadlines scaled by the time factor', () => {
    expect(deadlines(f, startClock(t0, 1))).toEqual({ total: t0 + 6 * MIN, section: t0 + 2 * MIN });
    expect(deadlines(f, startClock(t0, 2))).toEqual({ total: t0 + 12 * MIN, section: t0 + 4 * MIN });
  });

  it('replays section deadlines before the total deadline', () => {
    const r = advanceByClock(f, startClock(t0, 1.25), t0 + 8 * MIN);
    expect(r.changed).toBe(true);
    expect(r.clock.status).toBe('submitted');
    expect(r.clock.autoSubmitted).toBe(true);
    expect(r.clock.sectionTimes).toEqual({ A: 150_000, B: 300_000 });
    expect(r.clock.submittedAt).toBe(t0 + 7.5 * MIN);
  });

  it('moves to the next section at its deadline', () => {
    const r = advanceByClock(f, startClock(t0, 1), t0 + 120_001);
    expect(r.changed).toBe(true);
    expect(r.clock.status).toBe('in_progress');
    expect(r.clock.sectionIndex).toBe(1);
    expect(r.clock.sectionStartedAt).toBe(t0 + 120_000);
    expect(r.clock.sectionTimes).toEqual({ A: 120_000 });
  });

  it('does nothing before any deadline', () => {
    const c = startClock(t0, 1);
    const r = advanceByClock(f, c, t0 + 119_999);
    expect(r.changed).toBe(false);
    expect(r.clock).toEqual(c);
  });

  it('manual nextSection records the real time used', () => {
    const c = nextSection(f, startClock(t0, 1), t0 + 30_000);
    expect(c.sectionIndex).toBe(1);
    expect(c.sectionStartedAt).toBe(t0 + 30_000);
    expect(c.sectionTimes.A).toBe(30_000);
  });

  it('nextSection on the last section submits manually', () => {
    const c1 = nextSection(f, startClock(t0, 1), t0 + 30_000);
    const c2 = nextSection(f, c1, t0 + 90_000);
    expect(c2.status).toBe('submitted');
    expect(c2.autoSubmitted).toBe(false);
    expect(c2.submittedAt).toBe(t0 + 90_000);
    expect(c2.sectionTimes).toEqual({ A: 30_000, B: 60_000 });
  });

  it('submit records the section time and the auto flag', () => {
    const c = submit(f, startClock(t0, 1), t0 + 10_000, true);
    expect(c).toMatchObject({ status: 'submitted', autoSubmitted: true, submittedAt: t0 + 10_000 });
    expect(c.sectionTimes).toEqual({ A: 10_000 });
  });

  it('does not mutate its input', () => {
    const c = startClock(t0, 1);
    const copy = structuredClone(c);
    advanceByClock(f, c, t0 + 8 * MIN);
    nextSection(f, c, t0 + 1000);
    submit(f, c, t0 + 1000, false);
    expect(c).toEqual(copy);
  });

  it('exposes the grace constants', () => {
    expect(ONLINE_GRACE_MS).toBe(5_000);
    expect(OFFLINE_GRACE_MS).toBe(60_000);
  });

  it('accepts an answer 5 s late online but not 6 s', () => {
    const c = startClock(t0, 1);
    expect(acceptsAnswer(f, c, 0, t0 + 120_000 + 5_000, false)).toBe(true);
    expect(acceptsAnswer(f, c, 0, t0 + 120_000 + 6_000, false)).toBe(false);
  });

  it('accepts an answer 60 s late after offline but not 61 s', () => {
    const c = startClock(t0, 1);
    expect(acceptsAnswer(f, c, 0, t0 + 120_000 + 60_000, true)).toBe(true);
    expect(acceptsAnswer(f, c, 0, t0 + 120_000 + 61_000, true)).toBe(false);
  });

  it('rejects an answer for a section the candidate has left', () => {
    const c = nextSection(f, startClock(t0, 1), t0 + 30_000);
    expect(acceptsAnswer(f, c, 0, t0 + 31_000, false)).toBe(false);
    expect(acceptsAnswer(f, c, 1, t0 + 31_000, false)).toBe(true);
  });

  it('rejects an answer once the attempt is submitted', () => {
    const c = submit(f, startClock(t0, 1), t0 + 10_000, false);
    expect(acceptsAnswer(f, c, 0, t0 + 11_000, false)).toBe(false);
  });
});
