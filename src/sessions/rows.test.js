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

describe('places follow the number that is shown', () => {
  const row = (id, like, neutral, dislike) => ({
    id,
    n: like + neutral + dislike,
    like,
    neutral,
    dislike,
  });
  const places = (rows) => rows.map((r) => [r.id, r.place]);

  it('shares a place when "% liked" is the same, even if neutral and not-for-me differ underneath', () => {
    // A: like + neutral, B: like + not for me: both read "50% liked". C reads 100%, D nobody rated.
    const rows = normaliseResults(
      [row('A', 1, 1, 0), row('B', 1, 0, 1), row('C', 2, 0, 0), { id: 'D', n: 0 }],
      { scale: 'reaction', askBuy: false },
    );
    expect(places(rows)).toEqual([
      ['C', 1],
      ['A', 2],
      ['B', 2],
      ['D', null],
    ]);
  });

  it('inside a shared place the cup with fewer "not for me" comes first, then pour order', () => {
    const rows = normaliseResults([row('A', 1, 0, 1), row('B', 1, 1, 0), row('C', 1, 1, 0)], {
      scale: 'reaction',
      askBuy: false,
    });
    expect(places(rows)).toEqual([
      ['B', 1],
      ['C', 1],
      ['A', 1],
    ]);
  });

  it('places 1, 1, 3 when two cups tie at the top', () => {
    const rows = normaliseResults([row('A', 4, 0, 0), row('B', 2, 2, 0), row('C', 4, 0, 0)], {
      scale: 'reaction',
      askBuy: false,
    });
    expect(places(rows)).toEqual([
      ['A', 1],
      ['C', 1],
      ['B', 3],
    ]);
  });

  it('on the ten scale compares the average as shown, to one decimal: 7.04 and 7.0 both read 7, 7.1 does not', () => {
    const rows = normaliseResults(
      [
        { id: 'A', n: 25, tenSum: 176 },
        { id: 'B', n: 25, tenSum: 175 },
        { id: 'C', n: 10, tenSum: 71 },
      ],
      { scale: 'ten', askBuy: false },
    );
    expect(rows.map((r) => [r.id, r.average, r.place])).toEqual([
      ['C', 7.1, 1],
      ['A', 7, 2],
      ['B', 7, 2],
    ]);
  });
});
