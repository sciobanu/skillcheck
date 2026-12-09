import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  acceptsAnswer,
  acceptsStoredAnswer,
  advanceByClock,
  deadlines,
  nextSection,
  sectionWindow,
  startClock,
  submit,
} from '../src/clock.js';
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

  it('records sections that ended by time', () => {
    expect(advanceByClock(f, startClock(t0, 1), t0 + 3 * MIN).clock.timedOut).toEqual(['A']);
    expect(advanceByClock(f, startClock(t0, 1), t0 + 8 * MIN).clock.timedOut).toEqual(['A', 'B']);
    expect(startClock(t0, 1).timedOut).toEqual([]);
  });

  it('records the section left when the total deadline submits', () => {
    const f1 = { ...f, totalTimeMinutes: 1 } as AssessmentFile;
    const r = advanceByClock(f1, startClock(t0, 1), t0 + 2 * MIN);
    expect(r.clock.status).toBe('submitted');
    expect(r.clock.timedOut).toEqual(['A']);
    expect(r.clock.sectionTimes).toEqual({ A: MIN });
  });

  it('manual submit and nextSection never record a timeout', () => {
    expect(nextSection(f, startClock(t0, 1), t0 + 30_000).timedOut).toEqual([]);
    expect(submit(f, startClock(t0, 1), t0 + 30_000, false).timedOut).toEqual([]);
  });

  it('submit and nextSection leave a submitted clock unchanged', () => {
    const c = submit(f, startClock(t0, 1), t0 + 10_000, false);
    expect(submit(f, c, t0 + 20_000, true)).toEqual(c);
    expect(nextSection(f, c, t0 + 20_000)).toEqual(c);
  });

  it('sectionWindow derives starts and ends from sectionTimes', () => {
    const c = nextSection(f, startClock(t0, 1), t0 + 30_000);
    expect(sectionWindow(f, c, 0)).toEqual({ start: t0, end: t0 + 30_000 });
    expect(sectionWindow(f, c, 1)).toEqual({ start: t0 + 30_000, end: null });
  });

  it('accepts a late answer within grace after the clock advanced', () => {
    const c = advanceByClock(f, startClock(t0, 1), t0 + 2 * MIN + 10_000).clock;
    expect(c.sectionIndex).toBe(1);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 4_000, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 5_000, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 6_000, false)).toBe(false);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 59_000, true)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 61_000, true)).toBe(false);
    expect(acceptsStoredAnswer(f, c, 1, t0 + 2 * MIN + 11_000, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 1, t0 + 8 * MIN, false)).toBe(false);
  });

  it('accepts a late answer for the last section after a submission by time', () => {
    const c = advanceByClock(f, startClock(t0, 1), t0 + 7 * MIN).clock;
    expect(acceptsStoredAnswer(f, c, 1, t0 + 6 * MIN + 4_000, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 1, t0 + 6 * MIN + 6_000, false)).toBe(false);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 2 * MIN + 1_000, false)).toBe(true);
  });

  it('never accepts an answer for a section left by Next', () => {
    const c = nextSection(f, startClock(t0, 1), t0 + 30_000);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 31_000, false)).toBe(false);
    expect(acceptsStoredAnswer(f, c, 1, t0 + 31_000, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 5, t0 + 31_000, false)).toBe(false);
  });

  it('never accepts an answer after a manual submission', () => {
    const c = submit(f, startClock(t0, 1), t0 + 10_000, false);
    expect(acceptsStoredAnswer(f, c, 0, t0 + 11_000, false)).toBe(false);
  });

  it('handles a section without a time limit', () => {
    const f1 = {
      ...f,
      sections: f.sections.map((s, i) => (i === 0 ? { ...s, timeLimitMinutes: undefined } : s)),
    } as AssessmentFile;
    const c = startClock(t0, 1);
    expect(deadlines(f1, c).section).toBe(t0 + 6 * MIN);
    expect(advanceByClock(f1, c, t0 + 3 * MIN).changed).toBe(false);
    expect(acceptsStoredAnswer(f1, c, 0, t0 + 6 * MIN + 5_000, false)).toBe(true);
  });

  it('accepts an answer at exactly the total deadline plus grace', () => {
    const c = advanceByClock(f, startClock(t0, 1), t0 + 6 * MIN).clock;
    expect(c.status).toBe('submitted');
    expect(acceptsStoredAnswer(f, c, 1, t0 + 6 * MIN, false)).toBe(true);
    expect(acceptsStoredAnswer(f, c, 1, t0 + 6 * MIN + 5_000, false)).toBe(true);
  });

  it('replays across several sections', () => {
    const f3 = {
      ...f,
      totalTimeMinutes: 9,
      sections: [...f.sections, { ...f.sections[0], id: 'C', timeLimitMinutes: 3 }],
    } as AssessmentFile;
    const r = advanceByClock(f3, startClock(t0, 1), t0 + 7 * MIN);
    expect(r.clock.sectionIndex).toBe(2);
    expect(r.clock.timedOut).toEqual(['A', 'B']);
    expect(r.clock.sectionTimes).toEqual({ A: 2 * MIN, B: 4 * MIN });
    expect(sectionWindow(f3, r.clock, 1)).toEqual({ start: t0 + 2 * MIN, end: t0 + 6 * MIN });
  });

  it('advances exactly at a deadline', () => {
    const r = advanceByClock(f, startClock(t0, 1), t0 + 2 * MIN);
    expect(r.changed).toBe(true);
    expect(r.clock.sectionIndex).toBe(1);
    expect(r.clock.sectionStartedAt).toBe(t0 + 2 * MIN);
  });
});
