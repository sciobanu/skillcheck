import { describe, expect, it } from 'vitest';
import { activitySummary } from '../src/activity.js';

describe('activitySummary', () => {
  it('counts leaves, copies and pastes and sums the time away', () => {
    const events = [
      { t: 1_000, k: 'leave' as const },
      { t: 4_000, k: 'return' as const },
      { t: 5_000, k: 'copy' as const },
      { t: 6_000, k: 'paste' as const },
      { t: 7_000, k: 'paste' as const },
      { t: 10_000, k: 'leave' as const },
      { t: 12_500, k: 'return' as const },
    ];
    expect(activitySummary(events, 20_000)).toEqual({ leaves: 2, awayMs: 5_500, copies: 1, pastes: 2 });
  });

  it('a leave without a return counts until the end', () => {
    const events = [
      { t: 1_000, k: 'leave' as const },
      { t: 2_000, k: 'return' as const },
      { t: 8_000, k: 'leave' as const },
    ];
    expect(activitySummary(events, 10_000)).toEqual({ leaves: 2, awayMs: 3_000, copies: 0, pastes: 0 });
  });
});
