// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { buildBtcPayload, publishBlocker, describePublishError } from './resultsPublishing.js';
import { buildResultsSheet } from '../../marketing/resultsSheet.js';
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
    // All four quarter-final losers scored 10 and share 5th; teams that never reached the knockout keep the preliminary order from 9th
    expect(['Team 5', 'Team 6', 'Team 7', 'Team 8'].map((n) => by[n].place)).toEqual([5, 5, 5, 5]);
    expect(by['Team 9'].place).toBe(9);
    expect(by['Team 10']).toMatchObject({ place: 10, round: 'Preliminary' });
  });

  // Team 8 lost on side one. Its score and Team 7's are strings, as sums can be
  // returned as text. Neither preliminary order nor the opponent's total breaks ties.
  const withQuarterScores = (team7 = '9') =>
    build({
      bracketScores: [
        sc('m1', 't8', 't1', '12', 15),
        sc('m2', 't4', 't5', 25, 4),
        sc('m3', 't2', 't7', 16, team7),
        sc('m4', 't3', 't6', 22, 7),
        ...bracketScores.slice(4),
      ],
    });

  it('publishes and prints the same places in descending quarter-final score order', () => {
    const payload = withQuarterScores();
    const expected = [1, 2, 3, 4, 8, 7, 6, 5, 9, 10].map((n, i) => [i + 1, 'Team ' + n]);
    expect(payload.standings.map((row) => [row.place, row.name])).toEqual(expected);
    const sheet = buildResultsSheet(payload);
    const printed = Array.from(sheet.querySelectorAll('tbody tr'), (row) => [
      Number(row.cells[0].textContent),
      row.cells[1].textContent,
    ]);
    expect(printed).toEqual(expected);
  });

  it('explains how places 5 to 8 are decided on the printed sheet', () => {
    const payload = withQuarterScores();
    expect(payload.quarterfinalRanked).toBe(true);
    const sheet = buildResultsSheet(payload);
    expect(sheet.textContent).not.toMatch(/quarter-final teams share 5th/i);
    expect(sheet.textContent).toContain('ranked by quarter-final score, highest first');
  });

  it('ranks four equal confirmed totals as joint fifth and prints ninth next', () => {
    const payload = build();
    expect(payload.quarterfinalRanked).toBe(true);
    const expected = [5, 5, 5, 5, 9];
    expect(payload.standings.slice(4, 9).map((row) => row.place)).toEqual(expected);
    const sheet = buildResultsSheet(payload);
    const printed = Array.from(sheet.querySelectorAll('tbody tr'), (row) =>
      Number(row.cells[0].textContent),
    );
    expect(printed.slice(4, 9)).toEqual(expected);
    expect(sheet.textContent).toContain('ranked by quarter-final score, highest first');
  });

  it('shares fifth for equal totals and skips sixth despite different preliminary points', () => {
    const { standings } = withQuarterScores(12);
    expect(standings.slice(4, 8).map((row) => [row.name, row.place, row.round])).toEqual([
      ['Team 7', 5, 'Quarter-final'],
      ['Team 8', 5, 'Quarter-final'],
      ['Team 6', 7, 'Quarter-final'],
      ['Team 5', 8, 'Quarter-final'],
    ]);
  });

  it('never places a top-four team twice or promotes a preliminary team above ninth', () => {
    const { standings } = withQuarterScores();
    expect(standings.slice(0, 4)).toEqual(build().standings.slice(0, 4));
    expect(new Set(standings.map((row) => row.name)).size).toBe(teams.length);
    expect(
      standings.filter((row) => row.round === 'Preliminary').map((row) => [row.name, row.place]),
    ).toEqual([
      ['Team 9', 9],
      ['Team 10', 10],
    ]);
  });

  it('keeps a shared place if a quarter-final score is unconfirmed', () => {
    const payload = build({
      bracketScores: bracketScores.map((score) =>
        score.match_id === 'm1' ? { ...score, status: 'pending', team2_total: 0 } : score,
      ),
    });
    expect(payload.quarterfinalRanked).toBe(false);
    const sheet = buildResultsSheet(payload);
    expect(sheet.textContent).toMatch(/quarter-final teams share 5th/i);
    expect(sheet.textContent).not.toContain('ranked by quarter-final score');
    expect(payload.standings.slice(4, 9).map((row) => row.place)).toEqual([5, 5, 5, 5, 9]);
  });

  const withoutThird = (patch = {}) => ({
    bracketEntries: bracketEntries.filter((e) => e.slot.round !== 'third_place'),
    bracketScores: [
      sc('m1', 't1', 't8', 20, 12),
      sc('m2', 't4', 't5', 20, 4),
      sc('m3', 't2', 't7', 20, 9),
      sc('m4', 't3', 't6', 20, 7),
      // Team 4 is on the opposite side in the score row and had fewer preliminary points.
      { ...sc('m5', 't4', 't1', '14', 19), ...patch },
      sc('m6', 't2', 't3', 25, '9'),
      bracketScores[6],
    ],
  });

  it('publishes third and fourth by semi-final total without a third-place match', () => {
    const input = withoutThird();
    const podium = derivePodium({
      entries: input.bracketEntries,
      scores: input.bracketScores,
      teams,
    });
    expect(publishBlocker({ bracketEntries: input.bracketEntries, podium })).toBeNull();
    const payload = build(input);
    const expected = [1, 2, 4, 3, 8, 7, 6, 5, 9, 10].map((n, i) => [i + 1, 'Team ' + n]);
    expect(payload.standings.map((row) => [row.place, row.name])).toEqual(expected);
    expect(payload.standings.slice(2, 4).map((row) => row.round)).toEqual([
      '3rd place',
      '4th place',
    ]);
    expect(payload.podium.map((row) => [row.rank, row.name])).toEqual(expected.slice(0, 3));
    const sheet = buildResultsSheet(payload);
    expect(
      Array.from(sheet.querySelectorAll('tbody tr'), (row) => [
        Number(row.cells[0].textContent),
        row.cells[1].textContent,
      ]),
    ).toEqual(expected);
    expect(sheet.textContent).toContain('semi-final score');
    expect(sheet.textContent).not.toContain('3rd place match decides');
  });

  it.each([
    ['equal', { team1_total: 9 }],
    ['unconfirmed', { status: 'pending' }],
    ['missing', { team1_total: null }],
  ])(
    'shares third for %s semi-final totals and starts quarter-final placings at fifth',
    (reason, patch) => {
      const payload = build(withoutThird(patch));
      expect(payload.standings.map((row) => row.place)).toEqual([1, 2, 3, 3, 5, 6, 7, 8, 9, 10]);
      expect(payload.podium.map((row) => [row.rank, row.name])).toEqual([
        [1, 'Team 1'],
        [2, 'Team 2'],
        [3, 'Team 3'],
        [3, 'Team 4'],
      ]);
      const sheet = buildResultsSheet(payload);
      expect(
        Array.from(sheet.querySelectorAll('tbody tr'), (row) => Number(row.cells[0].textContent)),
      ).toEqual(payload.standings.map((row) => row.place));
      expect(sheet.textContent).toContain('share 3rd');
      expect(sheet.textContent).not.toContain('3rd place match decides');
    },
  );

  it('uses bracket slots for a shared third when a semi-final score row is absent', () => {
    const input = withoutThird();
    const payload = build({
      ...input,
      bracketScores: input.bracketScores.filter((score) => score.match_id !== 'm6'),
      scope: 'podium',
    });
    expect(payload.podium.map((row) => row.rank)).toEqual([1, 2, 3, 3]);
    expect(buildResultsSheet(payload).textContent).toContain('semi-final losers share 3rd');
  });

  it('does not publish an incomplete podium when the semi-final teams cannot be identified', () => {
    const input = withoutThird();
    expect(() =>
      build({
        ...input,
        bracketEntries: input.bracketEntries.filter((e) => e.slot.round !== 'semifinal'),
      }),
    ).toThrow(/podium_pending/);
  });

  it('uses the third-place match unchanged even if the fourth team scored more in its semi-final', () => {
    const scores = bracketScores.map((score) =>
      score.match_id === 'm5' ? { ...score, team2_total: 19 } : score,
    );
    const payload = build({ bracketScores: scores });
    expect(payload).toEqual(build());
    expect(payload.podium[2]).toMatchObject({ rank: 3, name: 'Team 3' });
    expect(buildResultsSheet(payload).textContent).toContain('3rd place match decides 3rd and 4th');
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
