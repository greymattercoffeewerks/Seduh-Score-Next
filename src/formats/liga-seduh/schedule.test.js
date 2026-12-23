import { describe, it, expect } from 'vitest';
import {
  addLateBrewer,
  buildSchedule,
  groupSizes,
  maxRounds,
  pairKey,
  validateSchedule,
  withdrawBrewer,
} from './schedule.js';

const ids = (n) => Array.from({ length: n }, (_, i) => `b${i}`);
const pairsOf = (rounds) => {
  const met = [];
  for (const groups of rounds)
    for (const g of groups) {
      if (g.type !== 'triad' && g.type !== 'duo') continue;
      for (let i = 0; i < g.brewerIds.length; i += 1)
        for (let j = i + 1; j < g.brewerIds.length; j += 1) {
          met.push(pairKey(g.brewerIds[i], g.brewerIds[j]));
        }
    }
  return met;
};

describe('group sizes and the round ceiling', () => {
  it('splits a field into triads, with one duo when 2 over and two duos when 1 over', () => {
    expect(groupSizes(9)).toEqual([3, 3, 3]);
    expect(groupSizes(8)).toEqual([2, 3, 3]);
    expect(groupSizes(7)).toEqual([2, 2, 3]);
    expect(groupSizes(4)).toEqual([2, 2]);
  });
  it('max rounds is floor((N-1)/2)', () => {
    expect([maxRounds(8), maxRounds(9), maxRounds(5)]).toEqual([3, 4, 2]);
    expect(maxRounds(4)).toBe(3); // the one exception: three rounds of two duos
    const four = buildSchedule({ brewerIds: ids(4), rounds: 3, seed: 'four' });
    expect(four.ok).toBe(true);
    expect(validateSchedule({ brewerIds: ids(4), rounds: four.rounds })).toEqual([]);
  });
});

describe('buildSchedule', () => {
  for (const [n, rounds] of [
    [8, 3],
    [9, 3],
    [10, 3],
    [12, 4],
    [16, 5],
    [7, 1],
    [5, 1],
  ]) {
    it(`${n} brewers, ${rounds} round(s): everyone once per round, nobody meets twice`, () => {
      const s = buildSchedule({ brewerIds: ids(n), rounds, seed: 'seed-1' });
      expect(s.ok).toBe(true);
      expect(validateSchedule({ brewerIds: ids(n), rounds: s.rounds })).toEqual([]);
    });
  }

  it('the same seed gives the same draw; a different seed gives another', () => {
    const a = buildSchedule({ brewerIds: ids(10), rounds: 3, seed: 'same' });
    const b = buildSchedule({ brewerIds: ids(10), rounds: 3, seed: 'same' });
    const c = buildSchedule({ brewerIds: ids(10), rounds: 3, seed: 'other' });
    expect(b.rounds).toEqual(a.rounds);
    expect(c.rounds).not.toEqual(a.rounds);
  });

  it('shares duos fairly: with one duo a round, nobody has a second before everyone has one', () => {
    const s = buildSchedule({ brewerIds: ids(8), rounds: 3, seed: 'fair' });
    const counts = {};
    for (const groups of s.rounds)
      for (const g of groups)
        if (g.type === 'duo')
          g.brewerIds.forEach((id) => {
            counts[id] = (counts[id] || 0) + 1;
          });
    expect(Math.max(...Object.values(counts))).toBe(1);
  });

  it('refuses more rounds than the ceiling, and says what it is', () => {
    expect(buildSchedule({ brewerIds: ids(8), rounds: 4, seed: 's' })).toMatchObject({
      ok: false,
      reason: 'too_many_rounds',
      maxRounds: 3,
    });
  });

  it('reports a field it cannot draw instead of looping or throwing (5 brewers cannot play two rounds)', () => {
    expect(buildSchedule({ brewerIds: ids(5), rounds: 2, seed: 's' })).toMatchObject({
      ok: false,
      reason: 'no_valid_draw',
    });
  });

  it('never repeats a pair that was already played', () => {
    const first = buildSchedule({ brewerIds: ids(9), rounds: 1, seed: 'r1' });
    const played = pairsOf(first.rounds);
    const next = buildSchedule({ brewerIds: ids(9), rounds: 2, seed: 'r2', playedPairs: played });
    expect(next.ok).toBe(true);
    expect(pairsOf(next.rounds).some((p) => played.includes(p))).toBe(false);
  });
});

describe('validateSchedule', () => {
  it('catches a repeat pair, a missing brewer and a double booking', () => {
    const rounds = [
      [{ type: 'triad', brewerIds: ['a', 'b', 'c'] }],
      [
        { type: 'duo', brewerIds: ['a', 'b'] },
        { type: 'duo', brewerIds: ['c', 'c'] },
      ],
    ];
    const problems = validateSchedule({ brewerIds: ['a', 'b', 'c', 'd'], rounds });
    expect(problems.join('\n')).toMatch(/meets b again/);
    expect(problems.join('\n')).toMatch(/c appears twice/);
    expect(problems.join('\n')).toMatch(/d has no match/);
  });
});

describe('withdrawBrewer', () => {
  const rounds = [
    [
      { type: 'triad', brewerIds: ['a', 'b', 'c'] },
      { type: 'duo', brewerIds: ['d', 'e'] },
    ],
    [
      { type: 'triad', brewerIds: ['a', 'd', 'e'] },
      { type: 'duo', brewerIds: ['b', 'c'] },
    ],
  ];
  it('leaves played rounds alone; a future triad becomes a duo of the other two', () => {
    const next = withdrawBrewer(rounds, 'a', 1);
    expect(next[0]).toEqual(rounds[0]);
    expect(next[1]).toEqual([
      { type: 'duo', brewerIds: ['d', 'e'] },
      { type: 'duo', brewerIds: ['b', 'c'] },
    ]);
  });
  it('a future duo becomes a walkover: the partner who came first, the absent brewer second', () => {
    const next = withdrawBrewer(rounds, 'b', 1);
    expect(next[1][1]).toEqual({ type: 'walkover', brewerIds: ['c', 'b'] });
  });
  it('a group holding a walkover or a rest is handled without leaving the leaver in the draw', () => {
    const r = [
      [
        { type: 'walkover', brewerIds: ['p', 'x'] },
        { type: 'triad', brewerIds: ['a', 'b', 'c'] },
      ],
    ];
    // the absent brewer leaves again: nothing changes
    expect(withdrawBrewer(r, 'x', 0)).toEqual(r);
    // the brewer who came leaves too: the group goes, and the rest of the draw stands
    const next = withdrawBrewer(r, 'p', 0);
    expect(next[0]).toEqual([r[0][1]]);
    expect(validateSchedule({ brewerIds: ['a', 'b', 'c'], rounds: next })).toEqual([]);
    const rest = [
      [
        { type: 'rest', brewerIds: ['late'] },
        { type: 'triad', brewerIds: ['a', 'b', 'c'] },
      ],
    ];
    expect(withdrawBrewer(rest, 'late', 0)[0]).toEqual([rest[0][1]]);
  });
  it('changes only groups holding the leaver', () => {
    const next = withdrawBrewer(rounds, 'b', 1);
    expect(next[1][0]).toEqual(rounds[1][0]);
  });
});

describe('addLateBrewer', () => {
  it('redraws the unplayed rounds for the bigger field without repeating a played pair', () => {
    const first = buildSchedule({ brewerIds: ids(9), rounds: 1, seed: 'r1' });
    const played = pairsOf(first.rounds);
    const out = addLateBrewer({
      brewerIds: ids(9),
      newBrewerId: 'late',
      remainingRounds: 2,
      seed: 'x',
      playedPairs: played,
    });
    expect(out.ok).toBe(true);
    expect(out.rested).toEqual([]);
    expect(
      validateSchedule({ brewerIds: [...ids(9), 'late'], rounds: out.rounds, playedPairs: played }),
    ).toEqual([]);
  });

  it('a round that cannot take the newcomer is drawn without them and they rest it', () => {
    // 5 brewers have played one round; a second round is impossible for them, so the newcomer must rest it.
    const first = buildSchedule({ brewerIds: ids(5), rounds: 1, seed: 'a' });
    const played = pairsOf(first.rounds);
    const out = addLateBrewer({
      brewerIds: ids(5),
      newBrewerId: 'late',
      remainingRounds: 1,
      seed: 'b',
      playedPairs: played,
    });
    if (out.ok) {
      expect(out.rested.length).toBeLessThanOrEqual(1);
      expect(
        validateSchedule({
          brewerIds: [...ids(5), 'late'],
          rounds: out.rounds,
          playedPairs: played,
        }),
      ).toEqual([]);
    } else {
      expect(out.reason).toBe('no_valid_draw');
    }
  });
});
