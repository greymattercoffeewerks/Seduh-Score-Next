import { describe, it, expect } from 'vitest';
import {
  roundsOf,
  firstOpenRound,
  playedPairsBefore,
  duoCountsBefore,
  toDrawPayload,
} from './playState.js';

const m = (round, position, type, brewerIds, extra = {}) => ({
  id: `${round}-${position}`,
  round,
  position,
  type,
  brewerIds,
  counts: {},
  confirmed: false,
  ...extra,
});
const matches = [
  m(1, 1, 'triad', ['a', 'b', 'c'], { confirmed: true }),
  m(1, 2, 'duo', ['d', 'e'], { confirmed: true }),
  m(2, 1, 'triad', ['a', 'd', 'e']),
  m(2, 2, 'duo', ['b', 'c']),
  m(3, 1, 'triad', ['a', 'c', 'e']),
  m(3, 2, 'duo', ['b', 'd']),
];

describe('playState', () => {
  it('groups matches into rounds', () => {
    expect(roundsOf(matches)).toHaveLength(3);
    expect(roundsOf(matches)[0][1]).toEqual({ type: 'duo', brewerIds: ['d', 'e'] });
  });
  it('the first open round is the first with nothing confirmed or counted', () => {
    expect(firstOpenRound(matches)).toBe(1);
    const started = matches.map((x) => (x.id === '2-1' ? { ...x, counts: { a: 1 } } : x));
    expect(firstOpenRound(started)).toBe(2);
    expect(firstOpenRound(matches.map((x) => ({ ...x, confirmed: true })))).toBeNull();
  });
  it('lists who has met before the open round, and duo counts', () => {
    const pairs = playedPairsBefore(matches, 1);
    expect(pairs.sort()).toEqual(['a|b', 'a|c', 'b|c', 'd|e']);
    expect(duoCountsBefore(matches, 1)).toEqual({ d: 1, e: 1 });
  });
  it('makes the draw payload for the open rounds only', () => {
    const payload = toDrawPayload(roundsOf(matches), 1);
    expect(payload.map((r) => r.round)).toEqual([2, 3]);
    expect(payload[0].groups[1]).toEqual({ position: 2, type: 'duo', entry_ids: ['b', 'c'] });
  });
  it('the Final is not part of the draw', () => {
    expect(
      roundsOf([...matches, m(4, 1, 'triad', ['a', 'b', 'c'], { isFinal: true })]),
    ).toHaveLength(3);
  });
});
