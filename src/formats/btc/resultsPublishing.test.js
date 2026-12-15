// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { buildBtcPayload, publishBlocker, describePublishError } from './resultsPublishing.js';
import { derivePodium } from './podium.js';

const teams = Array.from({ length: 10 }, (_, i) => ({
  id: `t${i + 1}`,
  name: `Team ${i + 1}`,
  country_code: i === 0 ? 'BN' : null,
}));
const seedingRows = teams.map((t, i) => ({
  teamId: t.id,
  seed: i + 1,
  wins: 1,
  played: 2,
  totalPoints: 100 - i * 5,
  tiedCount: 1,
  tiebreakRank: null,
  reason: null,
  groupResolved: true,
}));
const event = { id: 'e1', name: 'BTC Test Cup', format: 'btc', event_date: '2026-12-01' };
const times = [
  { teamId: 't1', round: 1, note: '5:00' },
  { teamId: 't1', round: 2, note: '5:30' },
];

// Quarter-finals 1v8, 4v5, 2v7, 3v6; t1, t4, t2, t3 win; t1 beats t4 and t2 beats t3 in the semis; t1 wins the
// final and t3 wins the 3rd place match over t4.
const slot = (round, label, matchId, t1, t2, s1, s2) => ({
  slot: {
    round,
    slot_label: label,
    match_id: matchId,
    team1_id: t1,
    team2_id: t2,
    seed_1: s1,
    seed_2: s2,
  },
  match: { id: matchId, status: 'confirmed', tiebreak_winner_team_id: null },
});
const bracketEntries = [
  slot('quarterfinal', 'qf1', 'm1', 't1', 't8', 1, 8),
  slot('quarterfinal', 'qf2', 'm2', 't4', 't5', 4, 5),
  slot('quarterfinal', 'qf3', 'm3', 't2', 't7', 2, 7),
  slot('quarterfinal', 'qf4', 'm4', 't3', 't6', 3, 6),
  slot('semifinal', 'sf1', 'm5', 't1', 't4'),
  slot('semifinal', 'sf2', 'm6', 't2', 't3'),
  slot('final', 'final', 'm7', 't1', 't2'),
  slot('third_place', 'third_place', 'm8', 't4', 't3'),
];
const sc = (id, a, b, x, y) => ({
  match_id: id,
  status: 'confirmed',
  team1_id: a,
  team2_id: b,
  team1_total: x,
  team2_total: y,
});
const bracketScores = [
  sc('m1', 't1', 't8', 20, 10),
  sc('m2', 't4', 't5', 20, 10),
  sc('m3', 't2', 't7', 20, 10),
  sc('m4', 't3', 't6', 20, 10),
  sc('m5', 't1', 't4', 20, 10),
  sc('m6', 't2', 't3', 20, 10),
  sc('m7', 't1', 't2', 18, 12),
  sc('m8', 't4', 't3', 10, 14),
];
const build = (overrides = {}) =>
  buildBtcPayload({
    event,
    teams,
    seedingRows,
    times,
    bracketEntries,
    bracketScores,
    ...overrides,
  });

describe('buildBtcPayload', () => {
  it('places the podium from the knockout and everyone else below', () => {
    const { standings, podium } = build();
    expect(podium.map((p) => [p.rank, p.name])).toEqual([
      [1, 'Team 1'],
      [2, 'Team 2'],
      [3, 'Team 3'],
    ]);
    const by = Object.fromEntries(standings.map((r) => [r.name, r]));
    expect(by['Team 4']).toMatchObject({ place: 4, round: '4th place' });
    // quarter-final losers share 5th; teams that never reached the knockout keep the preliminary order from 9th
    expect(['Team 5', 'Team 6', 'Team 7', 'Team 8'].map((n) => by[n].place)).toEqual([5, 5, 5, 5]);
    expect(by['Team 9'].place).toBe(9);
    expect(by['Team 10']).toMatchObject({ place: 10, round: 'Preliminary' });
  });

  it('keeps quarter-final losers on 5th when there is no 3rd place match', () => {
    const { standings } = build({
      bracketEntries: bracketEntries.filter((e) => e.slot.round !== 'third_place'),
      bracketScores: bracketScores.filter((s) => s.match_id !== 'm8'),
    });
    const by = Object.fromEntries(standings.map((r) => [r.name, r]));
    expect(['Team 5', 'Team 6', 'Team 7', 'Team 8'].map((n) => by[n].place)).toEqual([5, 5, 5, 5]);
  });

  it('carries points, the combined preliminary time and the country, and no ids or per-cup data', () => {
    const { standings } = build();
    expect(standings[0]).toEqual({
      place: 1,
      name: 'Team 1',
      cafe: 'Brunei',
      round: 'Champion',
      points: 100,
      round1: null,
      round2: null,
      timeSecs: 630,
    });
    expect(JSON.stringify(build())).not.toMatch(/t1"|teamId|judge/);
  });

  it('puts the final score in for the sheet’s highlight and leaves standings out of a podium-only publish', () => {
    const payload = build({ scope: 'podium' });
    expect(payload.finalScore).toEqual([{ score: 18 }, { score: 12 }]);
    expect(payload.standings).toBeUndefined();
    expect(payload.competitors).toBe(10);
  });

  it('says the champion’s final total first even when the champion is team 2', () => {
    const flipped = bracketScores.map((s) =>
      s.match_id === 'm7' ? sc('m7', 't2', 't1', 12, 18) : s,
    );
    const entries = bracketEntries.map((e) =>
      e.slot.match_id === 'm7' ? slot('final', 'final', 'm7', 't2', 't1') : e,
    );
    expect(build({ bracketScores: flipped, bracketEntries: entries }).finalScore).toEqual([
      { score: 18 },
      { score: 12 },
    ]);
  });

  it('refuses to build until the podium is decided', () => {
    const pending = bracketScores.filter((s) => s.match_id !== 'm8');
    expect(() => build({ bracketScores: pending })).toThrow(/podium_pending/);
    expect(() => build({ bracketEntries: [] })).toThrow(/no_bracket/);
  });
});

describe('publishBlocker', () => {
  it('names the first thing missing', () => {
    expect(publishBlocker({ bracketEntries: [], podium: { complete: false } })).toBe('no_bracket');
    const podium = derivePodium({ entries: bracketEntries, scores: bracketScores, teams });
    expect(publishBlocker({ bracketEntries, podium })).toBeNull();
    expect(publishBlocker({ bracketEntries, podium: { complete: false } })).toBe('podium_pending');
  });
});

describe('describePublishError', () => {
  it('says a test event is never published', () => {
    expect(describePublishError({ message: 'refusing to publish a test event' })).toMatch(
      /test event/,
    );
  });
});
