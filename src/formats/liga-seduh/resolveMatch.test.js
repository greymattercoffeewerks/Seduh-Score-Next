import { describe, it, expect } from 'vitest';
import {
  matchStage,
  resolveMatch,
  revotePool,
  voterCount,
  WALKOVER_POINTS,
} from './resolveMatch.js';

const triad = (counts, extra = {}) => ({
  type: 'triad',
  brewerIds: ['a', 'b', 'c'],
  counts,
  ...extra,
});
const duo = (counts, extra = {}) => ({ type: 'duo', brewerIds: ['a', 'b'], counts, ...extra });
const final = (counts, extra = {}) => ({
  type: 'triad',
  isFinal: true,
  brewerIds: ['a', 'b', 'c'],
  counts,
  ...extra,
});

describe('triad (votes are counted per cup, never per voter)', () => {
  it('2-1-0 is clean: placings follow the counts, points 3/1/0', () => {
    const r = resolveMatch(triad({ b: 2, a: 1 }));
    expect(r.placements).toEqual(['b', 'a', 'c']);
    expect(r.points).toEqual({ b: 3, a: 1, c: 0 });
    expect(r.votesRec).toEqual({ b: 2, a: 1, c: 0 });
    expect(r.kind).toBe('clean');
  });

  it('is not ready until every vote is in, and Confirm never shows early', () => {
    expect(matchStage(triad({ b: 2 }))).toBe('votes');
    expect(matchStage(triad({}))).toBe('votes');
    expect(resolveMatch(triad({ b: 2 }))).toBeNull();
  });

  it('3-0-0 sweep: the other two revote for 2nd and 3rd, and the revote adds no votes', () => {
    expect(matchStage(triad({ b: 3 }))).toBe('revote');
    expect(matchStage(triad({ b: 3 }, { revoteCounts: { c: 2 } }))).toBe('revote');
    const r = resolveMatch(triad({ b: 3 }, { revoteCounts: { c: 2, a: 1 } }));
    expect(r.placements).toEqual(['b', 'c', 'a']);
    expect(r.votesRec).toEqual({ b: 3, c: 0, a: 0 });
    expect(r.kind).toBe('sweep');
  });

  it('1-1-1 deadlock: the judge picks the winner (+1 vote), then a revote orders the rest', () => {
    const counts = { a: 1, b: 1, c: 1 };
    expect(matchStage(triad(counts))).toBe('judge');
    expect(matchStage(triad(counts, { judgeVote: 'c' }))).toBe('revote');
    const r = resolveMatch(triad(counts, { judgeVote: 'c', revoteCounts: { a: 2, b: 1 } }));
    expect(r.placements).toEqual(['c', 'a', 'b']);
    expect(r.votesRec).toEqual({ c: 2, a: 1, b: 1 });
    expect(r.judgeUsed).toBe(true);
  });

  it('a revote cannot be a vote for the cup already placed, nor the wrong total', () => {
    expect(matchStage(triad({ b: 3 }, { revoteCounts: { b: 2, c: 1 } }))).toBe('revote');
    expect(matchStage(triad({ b: 3 }, { revoteCounts: { c: 1, a: 1 } }))).toBe('revote');
    expect(matchStage(triad({ b: 3 }, { revoteCounts: { c: 4, a: -1 } }))).toBe('revote');
  });

  it('refuses a total that is too high, a cup outside the match, or a bad count', () => {
    expect(() => resolveMatch(triad({ a: 2, b: 2 }))).toThrow(RangeError);
    expect(() => matchStage(triad({ a: 2, z: 1 }))).toThrow(RangeError);
    expect(() => matchStage(triad({ a: 1.5, b: 1.5 }))).toThrow(RangeError);
    expect(() => matchStage(triad({ a: -1, b: 4 }))).toThrow(RangeError);
  });
});

describe('duo', () => {
  it('2-0 is clean, points 3/1', () => {
    const r = resolveMatch(duo({ a: 2 }));
    expect(r.points).toEqual({ a: 3, b: 1 });
  });
  it('1-1 needs the judge; the winner is recorded with +1 vote', () => {
    expect(matchStage(duo({ a: 1, b: 1 }))).toBe('judge');
    const r = resolveMatch(duo({ a: 1, b: 1 }, { judgeVote: 'b' }));
    expect(r.placements).toEqual(['b', 'a']);
    expect(r.votesRec).toEqual({ b: 2, a: 1 });
  });
  it('a judge vote for someone outside the duo does not settle it', () => {
    expect(matchStage(duo({ a: 1, b: 1 }, { judgeVote: 'z' }))).toBe('judge');
  });
});

describe('walkover', () => {
  it('the brewer who came wins the walkover points; the absent one scores 0', () => {
    const r = resolveMatch({ type: 'walkover', brewerIds: ['a', 'b'] });
    expect(r.points).toEqual({ a: WALKOVER_POINTS, b: 0 });
    expect(r.kind).toBe('walkover');
  });
});

describe('Final (5 votes: 3 brewers + 2 external judges simply add to the total)', () => {
  it('3-2-0 is clean', () => {
    const r = resolveMatch(final({ a: 3, b: 2 }));
    expect(r.placements).toEqual(['a', 'b', 'c']);
  });
  it('2-2-1: the third cup is out; all five revote between the level pair', () => {
    const counts = { a: 2, b: 2, c: 1 };
    expect(matchStage(final(counts))).toBe('revote');
    const r = resolveMatch(final(counts, { revoteCounts: { b: 3, a: 2 } }));
    expect(r.placements).toEqual(['b', 'a', 'c']);
    expect(r.kind).toBe('level_top');
  });
  it('3-1-1 (legacy gap): 2nd and 3rd are level, so they revote instead of falling to list order', () => {
    const counts = { a: 3, b: 1, c: 1 };
    expect(matchStage(final(counts))).toBe('revote');
    const r = resolveMatch(final(counts, { revoteCounts: { c: 3, b: 2 } }));
    expect(r.placements).toEqual(['a', 'c', 'b']);
    expect(r.kind).toBe('level_bottom');
    expect(r.votesRec).toEqual({ a: 3, b: 1, c: 1 });
  });
  it('a Final revote totals all five voters, not only the brewers', () => {
    const counts = { a: 3, b: 1, c: 1 };
    expect(matchStage(final(counts, { revoteCounts: { c: 2, b: 1 } }))).toBe('revote');
  });
  it('a Final takes five votes in all; a sixth is refused', () => {
    expect(matchStage(final({ a: 2, b: 2 }))).toBe('votes');
    expect(() => matchStage(final({ a: 3, b: 3 }))).toThrow(RangeError);
  });
  it('a two-brewer Final (4 votes): 2-2 goes to the tiebreaker judge', () => {
    const f = { type: 'duo', isFinal: true, brewerIds: ['a', 'b'], counts: { a: 2, b: 2 } };
    expect(matchStage(f)).toBe('judge');
    expect(resolveMatch({ ...f, judgeVote: 'a' }).placements).toEqual(['a', 'b']);
  });
});

describe('revotePool (who the second vote is between)', () => {
  it('none for a clean 2-1-0, a short total, or a duo', () => {
    expect(revotePool(triad({ b: 2, a: 1 }))).toBeNull();
    expect(revotePool(triad({ b: 2 }))).toBeNull();
    expect(revotePool(duo({ a: 1, b: 1 }))).toBeNull();
  });
  it('a sweep: the two cups that got nothing', () => {
    expect(revotePool(triad({ b: 3 })).sort()).toEqual(['a', 'c']);
  });
  it('a deadlock: nothing until the judge picks, then the other two', () => {
    expect(revotePool(triad({ a: 1, b: 1, c: 1 }))).toBeNull();
    expect(revotePool(triad({ a: 1, b: 1, c: 1 }, { judgeVote: 'c' })).sort()).toEqual(['a', 'b']);
  });
  it('the level pair, at the top or the bottom (Final too)', () => {
    expect(revotePool(final({ a: 2, b: 2, c: 1 })).sort()).toEqual(['a', 'b']);
    expect(revotePool(final({ a: 3, b: 1, c: 1 })).sort()).toEqual(['b', 'c']);
  });
  it('voterCount: triad 3, duo 2, Final 5, two-brewer Final 4', () => {
    expect(voterCount(triad({}))).toBe(3);
    expect(voterCount(duo({}))).toBe(2);
    expect(voterCount(final({}))).toBe(5);
    expect(voterCount({ type: 'duo', isFinal: true, brewerIds: ['a', 'b'] })).toBe(4);
  });

  describe('one brewer absent from a group of three', () => {
    const base = { type: 'triad', brewerIds: ['a', 'b', 'c'], absentId: 'c' };
    it('plays as a duo between the two who came: 2 voters, 3 and 1 points, the absent brewer 0', () => {
      expect(voterCount(base)).toBe(2);
      expect(matchStage({ ...base, counts: { a: 1 } })).toBe('votes');
      const r = resolveMatch({ ...base, counts: { a: 2 } });
      expect(r.placements).toEqual(['a', 'b']);
      expect(r.points).toEqual({ a: 3, b: 1 });
      expect(r.absent).toEqual(['c']);
    });
    it('a 1-1 split goes to the tiebreaker judge, as for any duo', () => {
      const level = { ...base, counts: { a: 1, b: 1 } };
      expect(matchStage(level)).toBe('judge');
      expect(resolveMatch({ ...level, judgeVote: 'b' }).placements).toEqual(['b', 'a']);
    });
    it('refuses a vote for the absent brewer, and an absent brewer on a duo or a Final', () => {
      expect(() => resolveMatch({ ...base, counts: { c: 1, a: 1 } })).toThrow(RangeError);
      expect(() => matchStage({ ...base, type: 'duo', brewerIds: ['a', 'c'] })).toThrow(RangeError);
      expect(() => matchStage({ ...base, isFinal: true })).toThrow(RangeError);
    });
  });
});
