import { describe, expect, it } from 'vitest';
import { activityLog, activitySummary, type ActivityEvent } from '../src/activity.js';

const ev = (t: number, k: ActivityEvent['k']) => ({ t, k });

describe('activitySummary', () => {
  it('counts leaves, copies, pastes, captures and selects and sums the time away', () => {
    const events = [
      ev(1_000, 'leave'),
      ev(4_000, 'return'),
      ev(5_000, 'copy'),
      ev(6_000, 'paste'),
      ev(7_000, 'paste'),
      ev(8_000, 'capture'),
      ev(9_000, 'select'),
      ev(9_500, 'select'),
      ev(10_000, 'leave'),
      ev(12_500, 'return'),
    ];
    expect(activitySummary(events, 20_000)).toEqual({ leaves: 2, awayMs: 5_500, copies: 1, pastes: 2, captures: 1, selects: 2, closes: 0, closedMs: 0 });
  });

  it('a leave without a return counts until the end', () => {
    const events = [ev(1_000, 'leave'), ev(2_000, 'return'), ev(8_000, 'leave')];
    expect(activitySummary(events, 10_000)).toEqual({ leaves: 2, awayMs: 3_000, copies: 0, pastes: 0, captures: 0, selects: 0, closes: 0, closedMs: 0 });
  });
});

describe('activityLog', () => {
  it('a close and the next reopen make one closed period; the leave just before the close is part of it', () => {
    const log = activityLog([ev(10_000, 'leave'), ev(10_200, 'close'), ev(200_000, 'reopen'), ev(205_000, 'copy')], 300_000);
    expect(log.closed).toEqual([{ from: 10_200, to: 200_000 }]);
    expect(log.away).toEqual([]);
    expect(log.lines.map((l) => [l.t, l.k, l.after])).toEqual([
      [10_200, 'close', undefined],
      [200_000, 'reopen', 189_800],
      [205_000, 'copy', undefined],
    ]);
    expect(log.summary).toMatchObject({ leaves: 0, awayMs: 0, closes: 1, closedMs: 189_800, copies: 1 });
  });

  it('a close long after leaving keeps the time away before it', () => {
    const log = activityLog([ev(10_000, 'leave'), ev(70_000, 'close'), ev(90_000, 'reopen')], 100_000);
    expect(log.away).toEqual([{ from: 10_000, to: 70_000 }]);
    expect(log.closed).toEqual([{ from: 70_000, to: 90_000 }]);
    expect(log.lines.map((l) => l.k)).toEqual(['leave', 'close', 'reopen']);
  });

  it('a return lists the time away it ends', () => {
    const log = activityLog([ev(1_000, 'leave'), ev(13_000, 'return')], 20_000);
    expect(log.lines.map((l) => [l.k, l.after])).toEqual([
      ['leave', undefined],
      ['return', 12_000],
    ]);
  });

  it('a reopen without a close ends the time away and is listed on its own', () => {
    const log = activityLog([ev(1_000, 'leave'), ev(50_000, 'reopen')], 60_000);
    expect(log.away).toEqual([{ from: 1_000, to: 50_000 }]);
    expect(log.closed).toEqual([]);
    expect(log.lines.map((l) => [l.k, l.after])).toEqual([
      ['leave', undefined],
      ['reopen', undefined],
    ]);
  });

  it('a page closed and never opened again stays closed until the end', () => {
    const log = activityLog([ev(5_000, 'close')], 30_000);
    expect(log.closed).toEqual([{ from: 5_000, to: 30_000 }]);
    expect(log.summary).toMatchObject({ closes: 1, closedMs: 25_000 });
  });

  it('keeps extra fields, such as the section, on the lines', () => {
    const log = activityLog([{ t: 1, k: 'copy' as const, s: 2 }], 10);
    expect(log.lines).toEqual([{ t: 1, k: 'copy', s: 2 }]);
  });
});
