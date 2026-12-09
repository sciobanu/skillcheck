import { describe, expect, it } from 'vitest';
import { timeFactorOf } from '../src/extra.js';

describe('timeFactorOf', () => {
  it('maps extra time to a factor', () => {
    expect([0, 25, 50, 100].map((x) => timeFactorOf(x as 0 | 25 | 50 | 100))).toEqual([1, 1.25, 1.5, 2]);
  });

  it('throws a RangeError for other values', () => {
    expect(() => timeFactorOf(30 as 0)).toThrow(RangeError);
  });
});
