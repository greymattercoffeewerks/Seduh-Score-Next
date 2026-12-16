import { describe, it, expect } from 'vitest';
import { placeTiers } from './knockoutPlacing.js';

describe('placeTiers', () => {
  it('shares a place inside a tier and leaves a gap after it', () => {
    const out = placeTiers([['a'], ['b'], ['c'], ['d'], ['e', 'f', 'g', 'h'], ['i']]);
    expect(out.map((p) => [p.id, p.place])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 4],
      ['e', 5],
      ['f', 5],
      ['g', 5],
      ['h', 5],
      ['i', 9],
    ]);
  });

  it('lets two semi-final losers share 3rd when there is no 3rd place match', () => {
    const out = placeTiers([['w'], ['r'], ['x', 'y']]);
    expect(out.map((p) => p.place)).toEqual([1, 2, 3, 3]);
  });

  it('skips empty tiers without spending a place', () => {
    const out = placeTiers([['a'], [], ['b']]);
    expect(out.map((p) => [p.id, p.place, p.tier])).toEqual([
      ['a', 1, 0],
      ['b', 2, 1],
    ]);
  });

  it('numbers a sub-list from firstPlace and handles no tiers', () => {
    expect(placeTiers([['a', 'b'], ['c']], { firstPlace: 5 }).map((p) => p.place)).toEqual([
      5, 5, 7,
    ]);
    expect(placeTiers([])).toEqual([]);
  });
});
