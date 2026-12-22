import { describe, it, expect } from 'vitest';
import { pickFinalists, validateSettlement, finalField } from './finalists.js';

const row = (id, points, wins = 0, votes = 0, extra = {}) => ({
  id,
  points,
  wins,
  votes,
  withdrawn: false,
  ...extra,
});

describe('pickFinalists', () => {
  it('a clean top three is locked in with nothing to settle', () => {
    const p = pickFinalists([row('a', 9), row('b', 7), row('c', 5), row('d', 4)]);
    expect(p).toMatchObject({ locked: ['a', 'b', 'c'], contested: [], settled: true });
  });

  it('3rd and 4th level: the contested pair is offered and ONE place is open (legacy demanded three ticks)', () => {
    const p = pickFinalists([row('a', 9), row('b', 7), row('c', 5), row('d', 5)]);
    expect(p).toMatchObject({
      locked: ['a', 'b'],
      contested: ['c', 'd'],
      places: 1,
      settled: false,
    });
  });

  it('2nd to 4th level: 1st stays locked in (legacy dropped it) and two places are open among three', () => {
    const p = pickFinalists([row('a', 9), row('b', 5), row('c', 5), row('d', 5), row('e', 1)]);
    expect(p).toMatchObject({ locked: ['a'], places: 2 });
    expect(p.contested.sort()).toEqual(['b', 'c', 'd']);
  });

  it('level on points but not on wins is not a tie', () => {
    const p = pickFinalists([row('a', 9), row('b', 5, 2), row('c', 5, 1), row('d', 5, 0)]);
    expect(p.settled).toBe(true);
    expect(p.locked).toEqual(['a', 'b', 'c']);
  });

  it('a withdrawn brewer never reaches the Final: the next in the table takes the place', () => {
    const p = pickFinalists([
      row('a', 9),
      row('b', 8, 0, 0, { withdrawn: true }),
      row('c', 7),
      row('d', 6),
      row('e', 5),
    ]);
    expect(p.locked).toEqual(['a', 'c', 'd']);
  });

  it('fewer than three active brewers is flagged short', () => {
    const p = pickFinalists([row('a', 9), row('b', 7)]);
    expect(p).toMatchObject({ locked: ['a', 'b'], short: true });
  });
});

describe('validateSettlement', () => {
  const pick = pickFinalists([row('a', 9), row('b', 7), row('c', 5), row('d', 5)]);
  const good = { method: 'rock_paper_scissors', wentThrough: ['d'], recordedBy: 'org-1' };
  it('accepts exactly the open places from the contested group', () => {
    expect(validateSettlement(pick, good)).toEqual([]);
  });
  it('refuses the wrong count, someone not level, an unknown method, and no recorder', () => {
    expect(validateSettlement(pick, { ...good, wentThrough: ['c', 'd'] })).not.toEqual([]);
    expect(validateSettlement(pick, { ...good, wentThrough: ['a'] })).not.toEqual([]);
    expect(validateSettlement(pick, { ...good, method: 'arm_wrestle' })).not.toEqual([]);
    expect(validateSettlement(pick, { ...good, recordedBy: '' })).not.toEqual([]);
  });
  it('the Final field is the locked brewers plus the settled ones', () => {
    const rows = [row('a', 9), row('b', 7), row('c', 5), row('d', 5)];
    expect(finalField(rows, pick, good)).toEqual(['a', 'b', 'd']);
  });
});
