import { describe, it, expect } from 'vitest';
import { matchStage, resolveMatch, WALKOVER_POINTS } from './resolveMatch.js';

const triad = (votes, extra = {}) => ({
  type: 'triad',
  brewerIds: ['a', 'b', 'c'],
  votes,
  ...extra,
});
const duo = (votes, extra = {}) => ({ type: 'duo', brewerIds: ['a', 'b'], votes, ...extra });
const final = (votes, extra = {}) => ({
  type: 'triad',
  isFinal: true,
  brewerIds: ['a', 'b', 'c'],
  votes,
  ...extra,
});

describe('triad', () => {
  it('2-1-0 is clean: placings follow votes, points 3/1/0', () => {
    const r = resolveMatch(triad({ a: 'b', b: 'b', c: 'a' }));
    expect(r.placements).toEqual(['b', 'a', 'c']);
    expect(r.points).toEqual({ b: 3, a: 1, c: 0 });
    expect(r.votesRec).toEqual({ b: 2, a: 1, c: 0 });
    expect(r.kind).toBe('clean');
  });

  it('is not ready until every vote is in', () => {
    expect(matchStage(triad({ a: 'b', b: 'b' }))).toBe('votes');
    expect(resolveMatch(triad({ a: 'b', b: 'b' }))).toBeNull();
  });

  it('3-0-0 sweep: the other two revote for 2nd and 3rd, and the revote adds no votes', () => {
    const votes = { a: 'b', b: 'b', c: 'b' };
    expect(matchStage(triad(votes))).toBe('revote');
    const r = resolveMatch(triad(votes, { revote: { a: 'c', b: 'c', c: 'a' } }));
    expect(r.placements).toEqual(['b', 'c', 'a']);
    expect(r.votesRec).toEqual({ b: 3, c: 0, a: 0 });
  });

  it('1-1-1 deadlock: the judge picks the winner (+1 vote), then a revote orders the rest', () => {
    const votes = { a: 'b', b: 'c', c: 'a' };
    expect(matchStage(triad(votes))).toBe('judge');
    expect(matchStage(triad(votes, { judgeVote: 'c' }))).toBe('revote');
    const r = resolveMatch(triad(votes, { judgeVote: 'c', revote: { a: 'a', b: 'a', c: 'b' } }));
    expect(r.placements).toEqual(['c', 'a', 'b']);
    expect(r.votesRec).toEqual({ c: 2, a: 1, b: 1 });
    expect(r.judgeUsed).toBe(true);
  });

  it('rejects a vote from outside the match or for a brewer outside it', () => {
    expect(() => resolveMatch(triad({ a: 'b', b: 'b', z: 'a' }))).toThrow(RangeError);
    expect(() => resolveMatch(triad({ a: 'b', b: 'b', c: 'z' }))).toThrow(RangeError);
  });
});

describe('duo', () => {
  it('2-0 is clean, points 3/1', () => {
    const r = resolveMatch(duo({ a: 'a', b: 'a' }));
    expect(r.points).toEqual({ a: 3, b: 1 });
  });
  it('1-1 needs the judge; the winner is recorded with +1 vote', () => {
    expect(matchStage(duo({ a: 'a', b: 'b' }))).toBe('judge');
    const r = resolveMatch(duo({ a: 'a', b: 'b' }, { judgeVote: 'b' }));
    expect(r.placements).toEqual(['b', 'a']);
    expect(r.votesRec).toEqual({ b: 2, a: 1 });
  });
  it('a judge vote for someone outside the duo does not settle it', () => {
    expect(matchStage(duo({ a: 'a', b: 'b' }, { judgeVote: 'z' }))).toBe('judge');
  });
});

describe('walkover', () => {
  it('the brewer who came wins the walkover points; the absent one scores 0', () => {
    const r = resolveMatch({ type: 'walkover', brewerIds: ['a', 'b'] });
    expect(r.points).toEqual({ a: WALKOVER_POINTS, b: 0 });
    expect(r.kind).toBe('walkover');
  });
});

describe('Final (5 votes: 3 brewers + 2 external judges)', () => {
  const J = (one, two) => ({ judge_1: one, judge_2: two });
  it('3-2-0 is clean', () => {
    const r = resolveMatch(final({ a: 'a', b: 'a', c: 'b', ...J('a', 'b') }));
    expect(r.placements).toEqual(['a', 'b', 'c']);
  });
  it('2-2-1: the third cup is out; all five revote between the level pair', () => {
    const votes = { a: 'a', b: 'b', c: 'c', ...J('a', 'b') };
    expect(matchStage(final(votes))).toBe('revote');
    const revote = { a: 'b', b: 'b', c: 'a', ...J('a', 'b') };
    const r = resolveMatch(final(votes, { revote }));
    expect(r.placements).toEqual(['b', 'a', 'c']);
    expect(r.kind).toBe('level_top');
  });
  it('3-1-1 (legacy gap): 2nd and 3rd are level, so they revote instead of falling to list order', () => {
    const votes = { a: 'a', b: 'a', c: 'b', ...J('a', 'c') };
    expect(matchStage(final(votes))).toBe('revote');
    const revote = { a: 'c', b: 'c', c: 'b', ...J('b', 'c') };
    const r = resolveMatch(final(votes, { revote }));
    expect(r.placements).toEqual(['a', 'c', 'b']);
    expect(r.kind).toBe('level_bottom');
    expect(r.votesRec).toEqual({ a: 3, b: 1, c: 1 });
  });
  it('a Final revote needs all five voters, not only the brewers', () => {
    const votes = { a: 'a', b: 'a', c: 'b', ...J('a', 'c') };
    expect(matchStage(final(votes, { revote: { a: 'c', b: 'c', c: 'b' } }))).toBe('revote');
  });
  it('a two-brewer Final (4 votes): 2-2 goes to the tiebreaker judge', () => {
    const f = {
      type: 'duo',
      isFinal: true,
      brewerIds: ['a', 'b'],
      votes: { a: 'a', b: 'b', ...J('a', 'b') },
    };
    expect(matchStage(f)).toBe('judge');
    expect(resolveMatch({ ...f, judgeVote: 'a' }).placements).toEqual(['a', 'b']);
  });
});
