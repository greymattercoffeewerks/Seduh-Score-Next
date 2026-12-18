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

describe('placeTiers with scored tiers', () => {
  it('shares fifth across four equal scores and starts the next tier at ninth', () => {
    const placed = placeTiers([{ ids: ['a', 'b', 'c', 'd'], scoreOf: () => 10 }, ['e']], {
      firstPlace: 5,
    });
    expect(placed.map(({ place }) => place)).toEqual([5, 5, 5, 5, 9]);
  });

  it('orders scores descending, shares exact ties and counts every member toward the next place', () => {
    const scores = { a: 7, b: 4, c: 9, d: 7 };
    const ids = Object.freeze(['a', 'b', 'c', 'd']);
    const placed = placeTiers([
      ['w'],
      ['x'],
      ['y', 'z'],
      { ids, scoreOf: (id) => scores[id] },
      ['e'],
    ]);
    expect(placed.slice(4)).toEqual([
      { id: 'c', place: 5, tier: 3 },
      { id: 'a', place: 6, tier: 3 },
      { id: 'd', place: 6, tier: 3 },
      { id: 'b', place: 8, tier: 3 },
      { id: 'e', place: 9, tier: 4 },
    ]);
  });
});
