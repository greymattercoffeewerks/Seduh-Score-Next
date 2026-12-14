// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  SEEDING_REASON_MAX,
  fetchSeedingOrder,
  fetchPrelimTimes,
  teamTimeEvidence,
  groupTimeEvidence,
  isMissingSeedingView,
  isCutoffTieRefusal,
  CUTOFF_TIE_MESSAGE,
  blockingGroups,
  seedingTieGroups,
  validateSeedingOrder,
  recordSeedingTiebreak,
  seedingRefusal,
  describeSeedingError,
} from './seeding.js';

// A view row as PostgREST returns it (counts may be strings, ranks null).
const viewRow = (teamId, seed, points, wins, extra = {}) => ({
  event_id: 'ev1',
  team_id: teamId,
  seed,
  played: 3,
  wins,
  total_points: points,
  tied_count: 1,
  tiebreak_rank: null,
  reason: null,
  group_resolved: true,
  ...extra,
});

function fakeClient({ order = [], orderError = null, rpcError = null } = {}) {
  const rpcCalls = [];
  const filters = [];
  const tables = [];
  return {
    rpcCalls,
    filters,
    tables,
    from(table) {
      tables.push(table);
      const builder = {
        select: () => builder,
        eq(column, value) {
          filters.push([table, column, value]);
          return builder;
        },
        then(resolve, reject) {
          return Promise.resolve({ data: orderError ? null : order, error: orderError }).then(
            resolve,
            reject,
          );
        },
      };
      return builder;
    },
    rpc(name, args) {
      rpcCalls.push([name, args]);
      return Promise.resolve({ data: null, error: rpcError });
    },
  };
}

describe('fetchSeedingOrder', () => {
  it('coerces the numbers and returns best seed first, by team id (names are the screen\u2019s)', async () => {
    const client = fakeClient({
      order: [
        viewRow('b', '2', '40', '1', {
          tied_count: '2',
          tiebreak_rank: '2',
          reason: 'Cup-off',
          group_resolved: true,
        }),
        viewRow('a', '1', '45', '1'),
        viewRow('c', '3', '40', '1', { tied_count: '2', tiebreak_rank: '1', reason: 'Cup-off' }),
      ],
    });
    const rows = await fetchSeedingOrder('ev1', client);
    expect(rows.map((r) => [r.teamId, r.seed])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ]);
    expect(rows[1]).toEqual({
      teamId: 'b',
      seed: 2,
      wins: 1,
      totalPoints: 40,
      tiedCount: 2,
      tiebreakRank: 2,
      reason: 'Cup-off',
      groupResolved: true,
      decidedBy: null,
      timeSumSecs: null,
    });
    expect(rows[0].tiebreakRank).toBeNull();
    expect(rows[0].reason).toBeNull();
  });

  it('reads who settled a tie and the combined time (the database applies the committee time rule)', async () => {
    const client = fakeClient({
      order: [
        viewRow('a', '1', '40', '1', {
          tied_count: '2',
          tiebreak_rank: '1',
          reason: 'Shortest combined preliminary time (committee rule)',
          decided_by: 'time_rule',
          time_sum_secs: '970',
        }),
      ],
    });
    const [row] = await fetchSeedingOrder('ev1', client);
    expect(row).toMatchObject({ decidedBy: 'time_rule', timeSumSecs: 970 });
  });

  it('reads only this event, and only the one view', async () => {
    const client = fakeClient();
    await fetchSeedingOrder('ev1', client);
    expect(client.filters).toEqual([['btc_seeding_order', 'event_id', 'ev1']]);
    expect(client.tables).toEqual(['btc_seeding_order']);
  });

  it('treats anything but true as unresolved', async () => {
    const [row] = await fetchSeedingOrder(
      'ev1',
      fakeClient({ order: [viewRow('x', 1, 10, 0, { group_resolved: 'yes' })] }),
    );
    expect(row.groupResolved).toBe(false);
  });

  it('throws a failed read', async () => {
    await expect(
      fetchSeedingOrder('ev1', fakeClient({ orderError: new Error('view') })),
    ).rejects.toThrow('view');
  });
});

describe('isMissingSeedingView', () => {
  it('is only a relation that does not exist (PostgREST PGRST205, Postgres 42P01)', () => {
    expect(isMissingSeedingView({ code: 'PGRST205' })).toBe(true);
    expect(isMissingSeedingView({ code: '42P01' })).toBe(true);
    expect(isMissingSeedingView({ code: '42501' })).toBe(false);
    expect(isMissingSeedingView(new Error('Failed to fetch'))).toBe(false);
    expect(isMissingSeedingView(null)).toBe(false);
  });
});

describe('isCutoffTieRefusal', () => {
  it('recognises the database refusal for teams level across the cut-off, by its wording (it carries no hint)', () => {
    expect(
      isCutoffTieRefusal({
        message:
          'generate_btc_bracket: teams are tied for the 8th qualifying spot — resolve the tie',
      }),
    ).toBe(true);
    expect(isCutoffTieRefusal({ message: 'a bracket already exists for this event' })).toBe(false);
    expect(isCutoffTieRefusal(null)).toBe(false);
    expect(CUTOFF_TIE_MESSAGE).toMatch(/across the cut line/);
  });
});

describe('seedingTieGroups', () => {
  const row = (teamId, seed, points, wins, extra = {}) => ({
    teamId,
    seed,
    wins,
    totalPoints: points,
    tiedCount: 1,
    tiebreakRank: null,
    reason: null,
    groupResolved: true,
    ...extra,
  });
  const tied = (teamId, seed, points, wins, extra = {}) =>
    row(teamId, seed, points, wins, { tiedCount: 2, groupResolved: false, ...extra });

  it('finds no groups when nobody is level', () => {
    expect(seedingTieGroups([row('a', 1, 50, 2), row('b', 2, 40, 1)])).toEqual([]);
    expect(seedingTieGroups([])).toEqual([]);
  });

  it('groups teams level on POINTS (wins ignored), in seed order, with the group in seed order too', () => {
    const groups = seedingTieGroups([
      row('a', 1, 50, 2),
      tied('c', 3, 40, 1),
      tied('b', 2, 40, 1),
      tied('e', 5, 30, 1),
      tied('d', 4, 30, 1),
      // same points, different wins: STILL level (a tie is equal points since Build C)
      tied('f', 6, 30, 0),
    ]);
    expect(groups.map((g) => [g.firstSeed, g.lastSeed, g.teams.map((t) => t.teamId)])).toEqual([
      [2, 3, ['b', 'c']],
      [4, 6, ['d', 'e', 'f']],
    ]);
    expect(groups[0]).toMatchObject({ points: 40, resolved: false, reason: null });
    expect(groups[0]).not.toHaveProperty('wins');
  });

  it('carries who settled a resolved group, and nothing for an unresolved one', () => {
    const settled = (teamId, seed, decidedBy) =>
      tied(teamId, seed, 40, 1, { groupResolved: true, decidedBy, reason: 'r' });
    const groups = seedingTieGroups([
      settled('a', 8, 'time_rule'),
      settled('b', 9, 'time_rule'),
      tied('c', 3, 30, 1, { decidedBy: null }),
      tied('d', 4, 30, 1, { decidedBy: null }),
    ]);
    expect(groups.map((g) => [g.firstSeed, g.resolved, g.decidedBy])).toEqual([
      [3, false, null],
      [8, true, 'time_rule'],
    ]);
    // a time-rule group across the cut-off does not block the bracket
    expect(blockingGroups(groups)).toEqual([]);
  });

  it('marks only the group across the cut-off as deciding who qualifies', () => {
    const groups = seedingTieGroups([
      tied('a', 7, 20, 1),
      tied('b', 8, 20, 1),
      tied('c', 9, 10, 0),
      tied('d', 10, 10, 0),
      tied('e', 1, 90, 3),
      tied('f', 2, 90, 3),
    ]);
    expect(groups.map((g) => [g.firstSeed, g.decidesQualifying])).toEqual([
      [1, false],
      [7, false],
      [9, false],
    ]);
    const across = seedingTieGroups([tied('a', 8, 20, 1), tied('b', 9, 20, 1)]);
    expect(across[0].decidesQualifying).toBe(true);
    // a group wholly inside the top eight, or wholly outside it, does not block
    expect(seedingTieGroups([tied('a', 7, 20, 1), tied('b', 8, 20, 1)])[0].decidesQualifying).toBe(
      false,
    );
    expect(seedingTieGroups([tied('a', 9, 20, 1), tied('b', 10, 20, 1)])[0].decidesQualifying).toBe(
      false,
    );
  });

  it('is resolved only when every team in the group says so, and carries the recorded reason', () => {
    const resolved = seedingTieGroups([
      tied('a', 2, 40, 1, { groupResolved: true, tiebreakRank: 1, reason: 'Head to head' }),
      tied('b', 3, 40, 1, { groupResolved: true, tiebreakRank: 2, reason: 'Head to head' }),
    ]);
    expect(resolved[0]).toMatchObject({ resolved: true, reason: 'Head to head' });
    const partly = seedingTieGroups([
      tied('a', 2, 40, 1, { groupResolved: true }),
      tied('b', 3, 40, 1, { groupResolved: false }),
    ]);
    expect(partly[0].resolved).toBe(false);
  });
});

describe('validateSeedingOrder', () => {
  const group = ['a', 'b', 'c'];
  const ok = { orderedTeamIds: ['b', 'a', 'c'], groupTeamIds: group, reason: 'Won the cup-off' };

  it('accepts a full order with a reason', () => {
    expect(validateSeedingOrder(ok)).toBeNull();
  });

  it('refuses an order that is not exactly the group', () => {
    const message = 'The order must list every team in the group once.';
    expect(validateSeedingOrder({ ...ok, orderedTeamIds: ['a', 'b'] })).toEqual({
      field: 'form',
      message,
    });
    expect(validateSeedingOrder({ ...ok, orderedTeamIds: ['a', 'a', 'b'] })).toEqual({
      field: 'form',
      message,
    });
    expect(validateSeedingOrder({ ...ok, orderedTeamIds: ['a', 'b', 'x'] })).toEqual({
      field: 'form',
      message,
    });
    expect(validateSeedingOrder({ ...ok, orderedTeamIds: ['a', 'b', 'c', 'd'] })).toEqual({
      field: 'form',
      message,
    });
  });

  it('requires a reason, trimmed, within the limit', () => {
    expect(validateSeedingOrder({ ...ok, reason: '   ' })).toEqual({
      field: 'reason',
      message: 'Type a reason. It is kept with the event.',
    });
    expect(validateSeedingOrder({ ...ok, reason: 'x'.repeat(SEEDING_REASON_MAX) })).toBeNull();
    expect(
      validateSeedingOrder({ ...ok, reason: `  ${'x'.repeat(SEEDING_REASON_MAX)}  ` }),
    ).toBeNull();
    expect(validateSeedingOrder({ ...ok, reason: 'x'.repeat(SEEDING_REASON_MAX + 1) })).toEqual({
      field: 'reason',
      message: 'Keep the reason to 120 characters or fewer.',
    });
  });

  it('keeps the 120-character reason contract', () => {
    expect(validateSeedingOrder({ ...ok, reason: 'x'.repeat(120) })).toBeNull();
    expect(validateSeedingOrder({ ...ok, reason: 'x'.repeat(121) })).toEqual({
      field: 'reason',
      message: 'Keep the reason to 120 characters or fewer.',
    });
  });
});

describe('recordSeedingTiebreak', () => {
  it('sends the order best first with a trimmed reason', async () => {
    const client = fakeClient();
    await recordSeedingTiebreak('org1', 'ev1', ['b', 'a'], '  Cup-off  ', client);
    expect(client.rpcCalls).toEqual([
      [
        'record_btc_seeding_tiebreak',
        { p_org_id: 'org1', p_event_id: 'ev1', p_team_ids: ['b', 'a'], p_reason: 'Cup-off' },
      ],
    ]);
  });

  it('throws the RPC error, hint and all', async () => {
    const error = Object.assign(new Error('refused'), { hint: 'seeding_not_tied' });
    await expect(
      recordSeedingTiebreak('org1', 'ev1', ['a', 'b'], 'x', fakeClient({ rpcError: error })),
    ).rejects.toBe(error);
  });
});

describe('refusals', () => {
  it.each([
    ['seeding_bracket_exists', true],
    ['seeding_preliminary_open', true],
    ['seeding_not_tied', true],
    ['seeding_group_incomplete', true],
    ['seeding_group_invalid', true],
    ['seeding_event_not_found', false],
    ['seeding_reason_required', false],
    ['seeding_reason_too_long', false],
  ])('knows %s, and whether the screen is out of date (%s)', (hint, reload) => {
    const refusal = seedingRefusal({ hint });
    expect(refusal.reload).toBe(reload);
    expect(refusal.message.length).toBeGreaterThan(10);
    expect(describeSeedingError({ hint })).toBe(refusal.message);
  });

  it('words four refusals exactly, each with its next step', () => {
    const say = (hint) => seedingRefusal({ hint }).message;
    expect(say('seeding_preliminary_open')).toBe(
      'Confirm every match in rounds 1 and 2 before putting level teams in order.',
    );
    expect(say('seeding_group_incomplete')).toBe(
      'Another team is now level with this group. Put all the level teams in order.',
    );
    expect(say('seeding_group_invalid')).toBe(
      'We could not find those teams. The page is up to date. Try again.',
    );
    expect(say('seeding_event_not_found')).toBe(
      'We could not find this event. Check you are signed in to the right organisation.',
    );
  });

  it('keys on the hint, never on the wording, and falls back to the generic message', () => {
    expect(seedingRefusal({ message: 'the bracket already exists' })).toBeNull();
    expect(seedingRefusal(null)).toBeNull();
    expect(seedingRefusal({ hint: 'something_else' })).toBeNull();
    expect(describeSeedingError(Object.assign(new Error('boom'), { code: 'XX000' }))).toBe(
      'Something went wrong saving that — try again.',
    );
    expect(describeSeedingError(new Error('Offline'))).toBe('Offline');
  });
});

describe('seedingTieGroups: keys and reasons', () => {
  const row = (teamId, seed, points, wins, extra = {}) => ({
    teamId,
    seed,
    wins,
    totalPoints: points,
    tiedCount: 2,
    tiebreakRank: null,
    reason: null,
    groupResolved: false,
    ...extra,
  });

  it('keys a group by its points: "points-<n>", letters, digits and a hyphen only', () => {
    const [group] = seedingTieGroups([row('a', 2, 40, 1), row('b', 3, 40, 1)]);
    expect(group.key).toBe('points-40');
    expect(group.key).toMatch(/^[a-z0-9-]+$/);
    // 40 pts and 4 pts can never collide: the numbers are integers
    const keys = seedingTieGroups([
      row('a', 2, 40, 1),
      row('b', 3, 40, 0),
      row('c', 4, 4, 1),
      row('d', 5, 4, 1),
    ]).map((g) => g.key);
    expect(keys).toEqual(['points-40', 'points-4']);
  });

  it('quotes a reason only for a group that is fully ordered, never for a partly ordered one', () => {
    const partly = seedingTieGroups([
      row('a', 2, 40, 1, { groupResolved: false, tiebreakRank: 1, reason: 'Head to head' }),
      row('b', 3, 40, 1),
      row('c', 4, 40, 1),
    ]);
    expect(partly[0].resolved).toBe(false);
    expect(partly[0].reason).toBeNull();
    const done = seedingTieGroups([
      row('a', 2, 40, 1, { groupResolved: true, tiebreakRank: 1, reason: 'Head to head' }),
      row('b', 3, 40, 1, { groupResolved: true, tiebreakRank: 2, reason: 'Head to head' }),
    ]);
    expect(done[0].reason).toBe('Head to head');
  });
});

describe('blockingGroups', () => {
  const row = (teamId, seed, points, wins, extra = {}) => ({
    teamId,
    seed,
    wins,
    totalPoints: points,
    tiedCount: 2,
    tiebreakRank: null,
    reason: null,
    groupResolved: false,
    ...extra,
  });

  it('is the groups level across the cut-off that nobody has ordered, and nothing else', () => {
    const across = [row('a', 8, 20, 1), row('b', 9, 20, 1)];
    const inside = [row('c', 2, 90, 3), row('d', 3, 90, 3)];
    expect(
      blockingGroups(seedingTieGroups([...across, ...inside])).map((g) => g.firstSeed),
    ).toEqual([8]);
    const ordered = across.map((r, i) => ({
      ...r,
      groupResolved: true,
      tiebreakRank: i + 1,
      reason: 'x',
    }));
    expect(blockingGroups(seedingTieGroups([...ordered, ...inside]))).toEqual([]);
    expect(blockingGroups([])).toEqual([]);
  });
});

describe('seeding.js: boundaries the first tests did not pin', () => {
  const grouped = (rows) => seedingTieGroups(rows);
  const row = (teamId, seed, points, wins, extra = {}) => ({
    teamId,
    seed,
    wins,
    totalPoints: points,
    tiedCount: 2,
    tiebreakRank: null,
    reason: null,
    groupResolved: false,
    ...extra,
  });

  it('the same points with different wins are ONE group, not two', () => {
    const groups = grouped([
      row('a', 2, 40, 2),
      row('b', 3, 40, 2),
      row('c', 4, 40, 1),
      row('d', 5, 40, 1),
    ]);
    expect(groups.map((g) => [g.key, g.teams.map((t) => t.teamId)])).toEqual([
      ['points-40', ['a', 'b', 'c', 'd']],
    ]);
  });

  it('only the full refusal is the cut-off refusal, not any message that mentions a tie', () => {
    expect(isCutoffTieRefusal({ message: 'a knockout match is tied' })).toBe(false);
    expect(isCutoffTieRefusal({ message: 'tied' })).toBe(false);
  });

  it('a row with no reason at all reads as null', async () => {
    const client = {
      from: () => {
        const b = {
          select: () => b,
          eq: () => b,
          then: (resolve) =>
            Promise.resolve({
              data: [{ ...viewRow('x', 1, 10, 0), reason: undefined }],
              error: null,
            }).then(resolve),
        };
        return b;
      },
    };
    const [r] = await fetchSeedingOrder('ev1', client);
    expect(r.reason).toBeNull();
  });
});

describe('fetchPrelimTimes', () => {
  const rowOf = (teamId, round, note) => ({
    event_id: 'ev1',
    team_id: teamId,
    prelim_round: round,
    time_note: note,
  });

  it('reads only this event, and only the one view, coercing the round', async () => {
    const client = fakeClient({ order: [rowOf('a', '1', '8:12'), rowOf('a', 2, null)] });
    const times = await fetchPrelimTimes('ev1', client);
    expect(client.filters).toEqual([['btc_prelim_times', 'event_id', 'ev1']]);
    expect(times).toEqual([
      { teamId: 'a', round: 1, note: '8:12' },
      { teamId: 'a', round: 2, note: null },
    ]);
  });

  it('throws a failed read (the caller decides what that means)', async () => {
    await expect(
      fetchPrelimTimes('ev1', fakeClient({ orderError: new Error('view') })),
    ).rejects.toThrow('view');
  });
});

describe('teamTimeEvidence (the tie card times)', () => {
  const t = (teamId, round, note) => ({ teamId, round, note });

  it('lists rounds 1 and 2 as typed and sums them when both parse', () => {
    const e = teamTimeEvidence('a', [t('a', 1, '8:12'), t('a', 2, '09:05'), t('b', 1, '1:00')]);
    expect(e.rounds).toEqual([
      { round: 1, notes: ['8:12'] },
      { round: 2, notes: ['09:05'] },
    ]);
    expect(e.sumSecs).toBe(8 * 60 + 12 + 9 * 60 + 5);
    expect(e.bothAtLimit).toBe(false);
  });

  it('a missing round is empty (no time) and there is no sum', () => {
    const e = teamTimeEvidence('a', [t('a', 1, '8:12')]);
    expect(e.rounds[1]).toEqual({ round: 2, notes: [] });
    expect(e.sumSecs).toBeNull();
    expect(teamTimeEvidence('nobody', []).rounds).toEqual([
      { round: 1, notes: [] },
      { round: 2, notes: [] },
    ]);
  });

  it('a blank or null time is no time; a time that does not parse stays as typed with no sum', () => {
    expect(teamTimeEvidence('a', [t('a', 1, '  '), t('a', 2, null)]).rounds).toEqual([
      { round: 1, notes: [] },
      { round: 2, notes: [] },
    ]);
    const e = teamTimeEvidence('a', [t('a', 1, '8.12'), t('a', 2, '9:05')]);
    expect(e.rounds[0].notes).toEqual(['8.12']);
    expect(e.sumSecs).toBeNull();
    expect(teamTimeEvidence('a', [t('a', 1, '8:60'), t('a', 2, '9:05')]).sumSecs).toBeNull();
  });

  it('two times in one round are both shown and make the sum ambiguous, so it is left out', () => {
    const e = teamTimeEvidence('a', [t('a', 1, '8:12'), t('a', 1, '8:30'), t('a', 2, '9:05')]);
    expect(e.rounds[0].notes).toEqual(['8:12', '8:30']);
    expect(e.sumSecs).toBeNull();
  });

  it('a round beyond 2 is listed but is not part of the sum', () => {
    const e = teamTimeEvidence('a', [t('a', 1, '8:00'), t('a', 2, '9:00'), t('a', 3, '7:00')]);
    expect(e.rounds.map((r) => r.round)).toEqual([1, 2, 3]);
    expect(e.sumSecs).toBe(17 * 60);
  });

  it('is at the limit in both rounds only when both are exactly the preliminary limit (10:00)', () => {
    expect(teamTimeEvidence('a', [t('a', 1, '10:00'), t('a', 2, '10:00')]).bothAtLimit).toBe(true);
    expect(teamTimeEvidence('a', [t('a', 1, '10:00'), t('a', 2, '9:59')]).bothAtLimit).toBe(false);
    expect(teamTimeEvidence('a', [t('a', 1, '10:00')]).bothAtLimit).toBe(false);
    expect(teamTimeEvidence('a', [t('a', 1, '15:00'), t('a', 2, '15:00')]).bothAtLimit).toBe(false);
  });
});

describe('groupTimeEvidence', () => {
  const group = (...ids) => ({ teams: ids.map((teamId) => ({ teamId })) });
  const limit = (id) => [
    { teamId: id, round: 1, note: '10:00' },
    { teamId: id, round: 2, note: '10:00' },
  ];

  it('is at the limit only when EVERY team is', () => {
    expect(groupTimeEvidence(group('a', 'b'), [...limit('a'), ...limit('b')]).allAtLimit).toBe(
      true,
    );
    expect(groupTimeEvidence(group('a', 'b'), limit('a')).allAtLimit).toBe(false);
    expect(groupTimeEvidence(group('a', 'b'), []).allAtLimit).toBe(false);
  });

  it('has one entry per team, in the group order, with no times at all being fine', () => {
    const e = groupTimeEvidence(group('b', 'a'), []);
    expect(e.teams.map((x) => x.teamId)).toEqual(['b', 'a']);
    expect(e.teams.every((x) => x.sumSecs === null)).toBe(true);
  });
});
