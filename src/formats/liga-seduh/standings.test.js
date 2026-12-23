import { describe, it, expect } from 'vitest';
import { deriveStandings } from './standings.js';

const brewers = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const m = (type, brewerIds, counts, extra = {}) => ({
  type,
  brewerIds,
  counts,
  confirmed: true,
  ...extra,
});

describe('deriveStandings', () => {
  it('sums points, wins and votes from confirmed regular matches only', () => {
    const rows = deriveStandings(brewers, [
      m('triad', ['a', 'b', 'c'], { a: 2, b: 1 }),
      m('triad', ['a', 'b', 'c'], { a: 3 }, { revoteCounts: { b: 2, c: 1 }, confirmed: false }),
      m('triad', ['a', 'b', 'c'], { c: 3 }, { isFinal: true }),
    ]);
    const a = rows.find((r) => r.id === 'a');
    expect(a).toMatchObject({ played: 1, wins: 1, votes: 2, points: 3, position: 1 });
  });

  it('orders by points, then 1st places, then votes; level brewers share a position and the next skips', () => {
    const rows = deriveStandings(brewers, [
      m('duo', ['a', 'b'], { a: 2 }),
      m('duo', ['c', 'd'], { c: 2 }),
    ]);
    expect(rows.map((r) => [r.id, r.position])).toEqual([
      ['a', 1],
      ['c', 1],
      ['b', 3],
      ['d', 3],
    ]);
  });

  it('a withdrawn brewer keeps finished matches and a flagged row', () => {
    const rows = deriveStandings(
      [{ id: 'a' }, { id: 'b', withdrawnAfterRound: 1 }],
      [m('duo', ['a', 'b'], { b: 2 })],
    );
    const b = rows.find((r) => r.id === 'b');
    expect(b).toMatchObject({ withdrawn: true, points: 3, played: 1 });
  });

  it('counts walkovers won and missed so a tie at the cut can be judged', () => {
    const rows = deriveStandings(brewers, [
      { type: 'walkover', brewerIds: ['a', 'b'], confirmed: true },
    ]);
    expect(rows.find((r) => r.id === 'a')).toMatchObject({ walkoversWon: 1, points: 3 });
    expect(rows.find((r) => r.id === 'b')).toMatchObject({
      walkoversMissed: 1,
      points: 0,
      played: 0,
      seconds: 0,
    });
  });

  it('a brewer absent from one match scores 0 there, is not counted as having played, and stays in the event', () => {
    const rows = deriveStandings(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [
        {
          type: 'triad',
          brewerIds: ['a', 'b', 'c'],
          absentId: 'c',
          counts: { a: 2 },
          confirmed: true,
        },
      ],
    );
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect([by.a.points, by.b.points, by.c.points]).toEqual([3, 1, 0]);
    expect(by.c.played).toBe(0);
    expect(by.c.walkoversMissed).toBe(1);
    expect(by.c.withdrawn).toBe(false);
  });
});
