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
