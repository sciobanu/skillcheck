import { describe, expect, it } from 'vitest';
import { seededRng } from '../src/rng.js';

describe('seededRng', () => {
  it('seededRng output is pinned', () => {
    const r = seededRng('vettora');
    expect([r(), r(), r(), r(), r()]).toEqual([
      0.3741502994671464, 0.1294046863913536, 0.10797637305222452, 0.723010343965143, 0.15853989287279546,
    ]);
  });
});
