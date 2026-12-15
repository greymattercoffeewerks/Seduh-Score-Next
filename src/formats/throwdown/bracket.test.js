// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { deriveBracket, roundLabel } from './bracket.js';

const entries = ['A', 'B', 'C', 'D'].map((n) => ({ id: `e${n}`, display_name: n }));
const round = (id, position, phase = 'main') => ({ id, position, kind: 'pair', phase });
const match = (id, round_id, position, extra = {}) => ({
  id,
  round_id,
  position,
  result_kind: null,
  confirmed_at: null,
  walkover_winner_position: null,
  ...extra,
});
const slot = (id, match_id, position, entry_id) => ({ id, match_id, position, entry_id });
const taps = (slotId, n, matchId) =>
  Array.from({ length: n }, () => ({ slot_id: slotId, match_id: matchId }));

describe('deriveBracket', () => {
  it('is not started with no rounds, and projects nothing', () => {
    expect(deriveBracket({ rounds: [], matches: [], slots: [], votes: [], entries })).toMatchObject(
      {
        started: false,
        rounds: [],
        champion: null,
        playableMatches: [],
      },
    );
  });

  it('derives the winner from the vote rows, shows counts, and marks undecided matches playable', () => {
    const b = deriveBracket({
      rounds: [round('r1', 1)],
      matches: [
        match('m1', 'r1', 1, { result_kind: 'votes', confirmed_at: 't' }),
        match('m2', 'r1', 2),
      ],
      slots: [
        slot('s1', 'm1', 1, 'eA'),
        slot('s2', 'm1', 2, 'eB'),
        slot('s3', 'm2', 1, 'eC'),
        slot('s4', 'm2', 2, 'eD'),
      ],
      votes: [...taps('s1', 1, 'm1'), ...taps('s2', 2, 'm1')],
      entries,
    });
    const [m1, m2] = b.rounds[0].matches;
    expect(m1.sides.map((s) => [s.name, s.votes, s.winner])).toEqual([
      ['A', 1, false],
      ['B', 2, true],
    ]);
    expect(m2.playable).toBe(true);
    expect(m2.sides.every((s) => s.winner === null)).toBe(true);
    expect(b.playableMatches.map((m) => m.id)).toEqual(['m2']);
    expect(b.rounds[0].label).toBe('Semi-finals');
  });

  it('shows a walkover as its own result with the recorded winner, whatever the votes say', () => {
    const b = deriveBracket({
      rounds: [round('r1', 1)],
      matches: [
        match('m1', 'r1', 1, {
          result_kind: 'walkover',
          confirmed_at: 't',
          walkover_winner_position: 1,
        }),
      ],
      slots: [slot('s1', 'm1', 1, 'eA'), slot('s2', 'm1', 2, 'eB')],
      votes: taps('s2', 3, 'm1'),
      entries,
    });
    const m = b.rounds[0].matches[0];
    expect(m.resultKind).toBe('walkover');
    expect(m.sides.find((s) => s.winner).name).toBe('A');
  });

  it('treats a bye as decided, advancing the lone competitor, and not playable', () => {
    const b = deriveBracket({
      rounds: [round('r1', 1)],
      matches: [match('m1', 'r1', 1, { result_kind: 'bye', confirmed_at: 't' })],
      slots: [slot('s1', 'm1', 1, 'eA'), slot('s2', 'm1', 2, null)],
      votes: [],
      entries,
    });
    const m = b.rounds[0].matches[0];
    expect(m.isBye).toBe(true);
    expect(m.playable).toBe(false);
    expect(m.sides[0].winner).toBe(true);
    expect(m.sides[1].name).toBeNull();
  });

  it('names champion, runner-up and 3rd place only when decided, and is complete only when all are', () => {
    const base = {
      rounds: [round('r3', 3, 'third_place'), round('r4', 4)],
      matches: [match('m3', 'r3', 1), match('m4', 'r4', 1)],
      slots: [
        slot('a', 'm3', 1, 'eC'),
        slot('b', 'm3', 2, 'eD'),
        slot('c', 'm4', 1, 'eA'),
        slot('d', 'm4', 2, 'eB'),
      ],
      entries,
    };
    const open = deriveBracket({ ...base, votes: [] });
    expect(open.champion).toBeNull();
    expect(open.complete).toBe(false);
    expect(open.playableMatches).toHaveLength(2);
    const done = deriveBracket({
      ...base,
      matches: [
        match('m3', 'r3', 1, { result_kind: 'votes', confirmed_at: 't' }),
        match('m4', 'r4', 1, { result_kind: 'votes', confirmed_at: 't' }),
      ],
      votes: [...taps('c', 2, 'm4'), ...taps('d', 1, 'm4'), ...taps('b', 2, 'm3')],
    });
    expect(done).toMatchObject({ champion: 'A', runnerUp: 'B', thirdPlace: 'D', complete: true });
  });

  it('is not complete while the 3rd place match is still open, even with the Final decided', () => {
    const b = deriveBracket({
      rounds: [round('r3', 3, 'third_place'), round('r4', 4)],
      matches: [
        match('m3', 'r3', 1),
        match('m4', 'r4', 1, { result_kind: 'votes', confirmed_at: 't' }),
      ],
      slots: [
        slot('a', 'm3', 1, 'eC'),
        slot('b', 'm3', 2, 'eD'),
        slot('c', 'm4', 1, 'eA'),
        slot('d', 'm4', 2, 'eB'),
      ],
      votes: [...taps('c', 2, 'm4'), ...taps('d', 1, 'm4')],
      entries,
    });
    expect(b.champion).toBe('A');
    expect(b.thirdPlace).toBeNull();
    expect(b.complete).toBe(false);
  });

  it('names the champion when the Final was a walkover, and the 3rd place winner', () => {
    const b = deriveBracket({
      rounds: [round('r2', 2, 'third_place'), round('r3', 3)],
      matches: [
        match('m2', 'r2', 1, { result_kind: 'votes', confirmed_at: 't' }),
        match('m3', 'r3', 1, {
          result_kind: 'walkover',
          confirmed_at: 't',
          walkover_winner_position: 1,
        }),
      ],
      slots: [
        slot('a', 'm2', 1, 'eC'),
        slot('b', 'm2', 2, 'eD'),
        slot('c', 'm3', 1, 'eA'),
        slot('d', 'm3', 2, 'eB'),
      ],
      votes: taps('a', 2, 'm2'),
      entries,
    });
    expect(b.rounds.map((r) => r.label)).toEqual(['3rd place', 'Final']);
    expect(b).toMatchObject({ champion: 'A', runnerUp: 'B', thirdPlace: 'C', complete: true });
  });

  it('shows a walkover semi-final, the 3rd place match between its loser and the other loser, and the Final', () => {
    const b = deriveBracket({
      rounds: [round('r1', 1), round('r2', 2, 'third_place'), round('r3', 3)],
      matches: [
        match('m1', 'r1', 1, {
          result_kind: 'walkover',
          confirmed_at: 't',
          walkover_winner_position: 2,
        }),
        match('m2', 'r1', 2, { result_kind: 'votes', confirmed_at: 't' }),
        match('m3', 'r2', 1, { result_kind: 'votes', confirmed_at: 't' }),
        match('m4', 'r3', 1, { result_kind: 'votes', confirmed_at: 't' }),
      ],
      slots: [
        slot('a', 'm1', 1, 'eA'),
        slot('b', 'm1', 2, 'eB'),
        slot('c', 'm2', 1, 'eC'),
        slot('d', 'm2', 2, 'eD'),
        slot('e', 'm3', 1, 'eA'),
        slot('f', 'm3', 2, 'eD'),
        slot('g', 'm4', 1, 'eB'),
        slot('h', 'm4', 2, 'eC'),
      ],
      votes: [
        ...taps('c', 2, 'm2'),
        ...taps('d', 1, 'm2'),
        ...taps('e', 2, 'm3'),
        ...taps('g', 2, 'm4'),
      ],
      entries,
    });
    expect(b.rounds.map((r) => r.label)).toEqual(['Semi-finals', '3rd place', 'Final']);
    expect(b.rounds[0].matches[0].resultKind).toBe('walkover');
    expect(b).toMatchObject({ champion: 'B', runnerUp: 'C', thirdPlace: 'A', complete: true });
  });

  it('does not call a level confirmed-by-votes match decided for a winner (no inferred winner)', () => {
    const b = deriveBracket({
      rounds: [round('r1', 1)],
      matches: [match('m1', 'r1', 1, { result_kind: 'votes', confirmed_at: 't' })],
      slots: [slot('s1', 'm1', 1, 'eA'), slot('s2', 'm1', 2, 'eB')],
      votes: [...taps('s1', 1, 'm1'), ...taps('s2', 1, 'm1')],
      entries,
    });
    expect(b.rounds[0].matches[0].winnerSlotId).toBeNull();
    expect(b.champion).toBeNull();
  });
});

describe('deriveBracket: solo round', () => {
  const soloBracket = (extra = {}) =>
    deriveBracket({
      rounds: [round('r1', 1)],
      matches: [
        match('m1', 'r1', 1, { result_kind: 'votes', confirmed_at: 't' }),
        match('m2', 'r1', 2, { solo: true, ...extra }),
      ],
      slots: [
        slot('s1', 'm1', 1, 'eA'),
        slot('s2', 'm1', 2, 'eB'),
        slot('s3', 'm2', 1, 'eC'),
        slot('s4', 'm2', 2, null),
      ],
      votes: [...taps('s1', 1, 'm1'), ...taps('s2', 2, 'm1')],
      entries,
    });

  it('waits for the organiser: pending, listed in soloMatches, no winner', () => {
    const b = soloBracket();
    const m = b.rounds[0].matches[1];
    expect(m).toMatchObject({ isSolo: true, soloPending: true, decided: false, soloOutcome: null });
    expect(b.soloMatches.map((x) => x.id)).toEqual(['m2']);
    expect(m.winnerSlotId).toBeNull();
  });

  it('a brewer who went through is the winner of their match', () => {
    const b = soloBracket({ result_kind: 'solo', solo_outcome: 'advanced', confirmed_at: 't' });
    const m = b.rounds[0].matches[1];
    expect(m).toMatchObject({ decided: true, soloPending: false, soloOutcome: 'advanced' });
    expect(m.winnerSlotId).toBe('s3');
    expect(b.soloMatches).toEqual([]);
  });

  it('a failed brewer has no winner and keeps the reason for the console', () => {
    const b = soloBracket({
      result_kind: 'solo',
      solo_outcome: 'failed',
      solo_reason: 'Over time',
      confirmed_at: 't',
    });
    const m = b.rounds[0].matches[1];
    expect(m).toMatchObject({ decided: true, soloOutcome: 'failed', soloReason: 'Over time' });
    expect(m.winnerSlotId).toBeNull();
  });

  it('a failed solo that leaves one brewer standing makes them champion with no runner-up', () => {
    const b = soloBracket({
      result_kind: 'solo',
      solo_outcome: 'failed',
      solo_reason: 'Over time',
      confirmed_at: 't',
    });
    expect(b.champion).toBe('B');
    expect(b.runnerUp).toBeNull();
    expect(b.complete).toBe(true);
  });

  it('has no champion while the solo round is still waiting', () => {
    expect(soloBracket().champion).toBeNull();
  });

  it('a normal match is never solo', () => {
    const m = soloBracket().rounds[0].matches[0];
    expect(m).toMatchObject({ isSolo: false, soloPending: false, soloOutcome: null });
  });
});

describe('roundLabel', () => {
  it('names rounds from the matches that exist', () => {
    expect(roundLabel({ phase: 'main' }, 1, 3)).toBe('Final');
    expect(roundLabel({ phase: 'main' }, 2, 2)).toBe('Semi-finals');
    expect(roundLabel({ phase: 'main' }, 4, 1)).toBe('Quarter-finals');
    expect(roundLabel({ phase: 'main' }, 3, 1)).toBe('Round 1');
    expect(roundLabel({ phase: 'third_place' }, 1, 2)).toBe('3rd place');
  });
});
