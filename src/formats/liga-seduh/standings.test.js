import { describe, it, expect } from 'vitest';
import { deriveStandings } from './standings.js';

const brewers = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
const m = (type, brewerIds, votes, extra = {}) => ({
  type,
  brewerIds,
  votes,
  confirmed: true,
  ...extra,
});

describe('deriveStandings', () => {
  it('sums points, wins and votes from confirmed regular matches only', () => {
    const rows = deriveStandings(brewers, [
      m('triad', ['a', 'b', 'c'], { a: 'a', b: 'a', c: 'b' }),
      m(
        'triad',
        ['a', 'b', 'c'],
        { a: 'a', b: 'a', c: 'a' },
        { revote: { a: 'b', b: 'b', c: 'c' }, confirmed: false },
      ),
      m('triad', ['a', 'b', 'c'], { a: 'c', b: 'c', c: 'c' }, { isFinal: true }),
    ]);
    const a = rows.find((r) => r.id === 'a');
    expect(a).toMatchObject({ played: 1, wins: 1, votes: 2, points: 3, position: 1 });
  });

  it('orders by points, then 1st places, then votes; level brewers share a position and the next skips', () => {
    const rows = deriveStandings(brewers, [
      m('duo', ['a', 'b'], { a: 'a', b: 'a' }),
      m('duo', ['c', 'd'], { c: 'c', d: 'c' }),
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
      [m('duo', ['a', 'b'], { a: 'b', b: 'b' })],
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
});
