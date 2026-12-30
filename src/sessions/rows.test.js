import { describe, it, expect } from 'vitest';
import { normaliseResults } from './rows.js';

const raw = (o) => ({
  n: 0,
  like: 0,
  neutral: 0,
  dislike: 0,
  tenSum: 0,
  buyYes: 0,
  buyMaybe: 0,
  buyNo: 0,
  ...o,
});

describe('normaliseResults', () => {
  it('ranks by mean points, with ties in pour order, and leaves an unrated cup unranked at the end', () => {
    const rows = normaliseResults(
      [
        raw({ id: 'A' }),
        raw({ id: 'B', n: 2, like: 1, dislike: 1 }),
        raw({ id: 'C', n: 2, like: 2 }),
        raw({ id: 'D', n: 2, neutral: 2 }),
      ],
      { scale: 'reaction', askBuy: false },
    );
    expect(rows.map((r) => r.id)).toEqual(['C', 'B', 'D', 'A']);
    expect(rows[0]).toMatchObject({ percentLiked: 100, answered: true });
    expect(rows[3]).toMatchObject({ id: 'A', answered: false, percentLiked: null });
  });
  it('takes the 1 to 10 average to one decimal and counts only guests who answered the buying question', () => {
    const [r] = normaliseResults([raw({ id: 'A', n: 4, tenSum: 30, buyYes: 1, buyNo: 1 })], {
      scale: 'ten',
      askBuy: true,
    });
    expect(r.average).toBe(7.5);
    expect(r.buyN).toBe(2);
    expect(r.buyN).toBeLessThan(r.n);
  });
  it('has no buying data when the question was off', () => {
    const [r] = normaliseResults([raw({ id: 'A', n: 1, like: 1, buyYes: 1 })], {
      scale: 'reaction',
      askBuy: false,
    });
    expect(r.buy).toBeUndefined();
  });
});

describe('equal results share a place', () => {
  const row = (id, like, n = 4) => ({ id, n, like, neutral: n - like, dislike: 0 });
  it('ranks 1, 1, 3 for two cups at the top and one below, and no rank for an unrated cup', () => {
    const rows = normaliseResults([row('A', 4), row('B', 2), row('C', 4), { id: 'D', n: 0 }], {
      scale: 'reaction',
      askBuy: false,
    });
    expect(rows.map((r) => [r.id, r.place])).toEqual([
      ['A', 1],
      ['C', 1],
      ['B', 3],
      ['D', null],
    ]);
  });
  it('compares the unrounded mean on the ten scale: 7.04 and 7.0 both show 7, but are not tied', () => {
    const rows = normaliseResults(
      [
        { id: 'A', n: 25, tenSum: 176 },
        { id: 'B', n: 25, tenSum: 175 },
        { id: 'C', n: 4, tenSum: 28 },
      ],
      { scale: 'ten', askBuy: false },
    );
    expect(rows.map((r) => [r.id, r.average, r.place])).toEqual([
      ['A', 7, 1],
      ['B', 7, 2],
      ['C', 7, 2],
    ]);
  });
});
