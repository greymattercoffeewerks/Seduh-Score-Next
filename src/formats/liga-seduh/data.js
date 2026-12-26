// Liga Seduh's data layer. The database names live here and nowhere else (the contract is the project's
// LIGA-SEDUH-CLIENT-CONTRACT): reads are plain selects the organiser's RLS allows, writes go through the database's
// doors via the shared outbox (enqueued with a client-made operation id, so a replay does nothing, then flushed).
// Votes are COUNTS PER CUP: a tap sets one cup's count, it never records who voted for whom.
import { getSupabase } from '../../core/supabaseClient.js';
import {
  buildRpcHandler,
  enqueueOperation,
  flushOutbox,
  listAllOperations,
} from '../../core/outbox.js';

export const LIGA_OPERATIONS = Object.freeze({
  start: 'liga_start_event',
  setVotes: 'liga_set_votes',
  judgeVote: 'liga_set_judge_vote',
  confirm: 'liga_confirm_match',
  reopen: 'liga_reopen_match',
  markAbsent: 'liga_mark_absent',
  setBrought: 'liga_set_brought',
  withdraw: 'liga_withdraw_brewer',
  lateArrival: 'liga_add_late_brewer',
  finalJudges: 'liga_set_final_judges',
  startFinal: 'liga_start_final',
  confirmFinal: 'liga_confirm_final',
  undoFinal: 'liga_undo_final',
});

export const ligaOperationLabels = {
  liga_start_event: 'starting the draw',
  liga_set_votes: 'recording votes',
  liga_set_judge_vote: 'recording the judge pick',
  liga_confirm_match: 'confirming a match',
  liga_reopen_match: 'undoing a match result',
  liga_mark_absent: 'recording who did not come',
  liga_set_brought: 'noting what they brought',
  liga_withdraw_brewer: 'recording a withdrawal',
  liga_add_late_brewer: 'adding a late brewer',
  liga_set_final_judges: 'naming the Final judges',
  liga_start_final: 'starting the Final',
  liga_confirm_final: 'confirming the Final',
  liga_undo_final: 'undoing the Final',
};

const PAGE = 500;
async function readAll(client, table, columns, eventId, orderBy = 'id') {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await client
      .from(table)
      .select(columns)
      .eq('event_id', eventId)
      .order(orderBy)
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

// Everything one screen needs, read together. `matches` carry their seats and counts already joined.
export async function loadLiga(eventId, client = getSupabase()) {
  const [settings, draws, brewers, matches, seats, counts, settlements, judges, entries] =
    await Promise.all([
      client.from('liga_settings').select('*').eq('event_id', eventId).maybeSingle(),
      // one row per draw, redraw or late arrival (history kept); the newest is the seed in force
      readAll(client, 'liga_draws', 'id, seq, seed, created_at', eventId, 'seq'),
      readAll(
        client,
        'liga_brewers',
        'id, entry_id, joined_from_round, withdrawn_after_round',
        eventId,
      ),
      readAll(
        client,
        'liga_matches',
        'id, round, position, type, is_final, judge_vote_entry_id, absent_entry_id, confirmed_at',
        eventId,
      ),
      readAll(
        client,
        'liga_seats',
        'match_id, entry_id, position, device, filter_name',
        eventId,
        'match_id',
      ),
      readAll(
        client,
        'liga_vote_counts',
        'match_id, stage, cup_entry_id, votes',
        eventId,
        'match_id',
      ),
      readAll(
        client,
        'liga_tie_settlements',
        'id, method, tied_entry_ids, through_entry_ids, note, created_at',
        eventId,
      ),
      readAll(client, 'liga_final_judges', 'slot, name', eventId, 'slot'),
      readAll(
        client,
        'event_entries',
        'id, display_name, cafe, bib, withdrawn, created_at',
        eventId,
      ),
    ]);
  if (settings.error) throw settings.error;
  return {
    settings: settings.data ?? { rounds: null, devices_enabled: false, devices: [] },
    draws,
    seed: draws.at(-1)?.seed ?? null,
    settingsSaved: Boolean(settings.data),
    brewers,
    entries,
    settlements,
    judges,
    matches: assembleMatches(matches, seats, counts),
  };
}

// A match in the shape resolveMatch.js takes: { type, isFinal, brewerIds, counts, revoteCounts, judgeVote } plus the
// database's ids for the screen. Seats sort by position: in a walkover position 1 came and seat 2 did not, so `brewerIds` is
// [present, absent] as resolveMatch expects. A 'rest' match is one brewer sitting a round out.
export function assembleMatches(matches, seats, counts) {
  const seatsBy = Map.groupBy(seats, (s) => s.match_id);
  const countsBy = Map.groupBy(counts, (c) => c.match_id);
  return matches
    .map((m) => {
      const own = [...(seatsBy.get(m.id) ?? [])].sort((a, b) => a.position - b.position);
      const tally = (stage) =>
        Object.fromEntries(
          (countsBy.get(m.id) ?? [])
            .filter((c) => c.stage === stage && c.votes > 0)
            .map((c) => [c.cup_entry_id, c.votes]),
        );
      return {
        id: m.id,
        round: m.round,
        position: m.position,
        type: m.type,
        isFinal: m.is_final,
        brewerIds: own.map((s) => s.entry_id),
        // what each brewer brought to this match (free text, optional): the brewer type and the filter
        devices: Object.fromEntries(own.filter((s) => s.device).map((s) => [s.entry_id, s.device])),
        filters: Object.fromEntries(
          own.filter((s) => s.filter_name).map((s) => [s.entry_id, s.filter_name]),
        ),
        counts: tally('first'),
        revoteCounts: tally('revote'),
        judgeVote: m.judge_vote_entry_id ?? null,
        absentId: m.absent_entry_id ?? null,
        confirmed: Boolean(m.confirmed_at),
      };
    })
    .sort((a, b) => a.round - b.round || a.position - b.position);
}

// Setup is the one write that is a plain call (like Throwdown's): refused once the first match exists.
export async function saveSettings(orgId, eventId, s, client = getSupabase()) {
  const { error } = await client.rpc('liga_save_settings', {
    p_org_id: orgId,
    p_event_id: eventId,
    p_rounds: s.rounds,
    p_devices_enabled: Boolean(s.devicesEnabled),
    p_devices: s.devices ?? [],
    p_operation_id: crypto.randomUUID(),
  });
  if (error) throw error;
}

export function dataHandlers(client) {
  return Object.fromEntries(
    Object.values(LIGA_OPERATIONS).map((t) => [t, buildRpcHandler(client, t)]),
  );
}

// A screen registers ONE hook that runs right after a write is queued and BEFORE it is flushed, so the live-display publish
// is queued behind the write it describes and survives the screen being closed while the flush is stuck (BTC's pattern,
// core/publishIntent.js `enqueuePublishIntent`). It is told the operation type so it can skip writes the room never sees
// (a vote tap). A failing hook never fails the write.
let afterEnqueueHook = null;
export function setAfterEnqueueHook(fn) {
  afterEnqueueHook = typeof fn === 'function' ? fn : null;
}
// Clears the hook only if it is still the caller's own, so a screen torn down late cannot remove its successor's.
export function clearAfterEnqueueHook(own) {
  if (afterEnqueueHook === own) afterEnqueueHook = null;
}

async function submit(type, payload, handlers) {
  const operationId = crypto.randomUUID();
  const operation = await enqueueOperation(type, { p_operation_id: operationId, ...payload });
  try {
    await afterEnqueueHook?.(type);
  } catch (err) {
    console.error('liga data: the after-enqueue hook failed (the write itself is queued)', err);
  }
  let result = await flushOutbox(handlers);
  if (!result?.stopped && (await listAllOperations()).some((op) => op.id === operation.id)) {
    result = await flushOutbox(handlers);
  }
  return { operationId: operation.id, result };
}

export const startEvent = ({ orgId, eventId, seed, draw }, handlers) =>
  submit(
    LIGA_OPERATIONS.start,
    { p_org_id: orgId, p_event_id: eventId, p_seed: seed, p_draw: draw },
    handlers,
  );

// One cup's count (absolute, so a replay is harmless). stage: 'first' | 'revote'.
export const setVotes = ({ orgId, matchId, stage, cupEntryId, votes }, handlers) =>
  submit(
    LIGA_OPERATIONS.setVotes,
    {
      p_org_id: orgId,
      p_match_id: matchId,
      p_stage: stage,
      p_cup_entry_id: cupEntryId,
      p_votes: votes,
    },
    handlers,
  );

export const setJudgeVote = ({ orgId, matchId, entryId }, handlers) =>
  submit(
    LIGA_OPERATIONS.judgeVote,
    { p_org_id: orgId, p_match_id: matchId, p_entry_id: entryId },
    handlers,
  );

// What one brewer brought to one match (brewer type and filter, free text; a blank clears it). A note only: it never
// changes a vote or a point. Queued like every other write, so an offline Stage Manager loses nothing.
export const setBrought = ({ orgId, matchId, entryId, brewer, filter }, handlers) =>
  submit(
    LIGA_OPERATIONS.setBrought,
    {
      p_org_id: orgId,
      p_match_id: matchId,
      p_entry_id: entryId,
      p_brewer: brewer ?? null,
      p_filter: filter ?? null,
    },
    handlers,
  );

export const confirmMatch = ({ orgId, matchId, expectedPlacements }, handlers) =>
  submit(
    LIGA_OPERATIONS.confirm,
    { p_org_id: orgId, p_match_id: matchId, p_expected_placements: expectedPlacements },
    handlers,
  );

// expectedPlacements: the placings the organiser saw, so an undo cannot land on a result another device changed.
export const reopenMatch = ({ orgId, matchId, expectedPlacements }, handlers) =>
  submit(
    LIGA_OPERATIONS.reopen,
    { p_org_id: orgId, p_match_id: matchId, p_expected_placements: expectedPlacements },
    handlers,
  );

// One brewer of a group of three did not come to THIS match only (they stay in the event). The match becomes a duo between
// the two who came and the absent brewer scores 0. absent=false puts them back, allowed while no vote is recorded.
export const markAbsent = ({ orgId, matchId, entryId, absent }, handlers) =>
  submit(
    LIGA_OPERATIONS.markAbsent,
    { p_org_id: orgId, p_match_id: matchId, p_entry_id: entryId, p_absent: Boolean(absent) },
    handlers,
  );

// The database works out the changed groups itself (p_after_round and p_draw are accepted but ignored), so the screen shows
// a fresh read, never its own computed draw.
export const withdrawBrewer = ({ orgId, eventId, entryId }, handlers) =>
  submit(
    LIGA_OPERATIONS.withdraw,
    {
      p_org_id: orgId,
      p_event_id: eventId,
      p_entry_id: entryId,
      p_after_round: null,
      p_draw: null,
    },
    handlers,
  );

export const addLateBrewer = ({ orgId, eventId, entryId, fromRound, draw }, handlers) =>
  submit(
    LIGA_OPERATIONS.lateArrival,
    {
      p_org_id: orgId,
      p_event_id: eventId,
      p_entry_id: entryId,
      p_from_round: fromRound,
      p_draw: draw,
    },
    handlers,
  );

export const setFinalJudges = ({ orgId, eventId, judge1, judge2 }, handlers) =>
  submit(
    LIGA_OPERATIONS.finalJudges,
    { p_org_id: orgId, p_event_id: eventId, p_judge_1: judge1, p_judge_2: judge2 },
    handlers,
  );

export const startFinal = ({ orgId, eventId, entryIds, settlement = null }, handlers) =>
  submit(
    LIGA_OPERATIONS.startFinal,
    { p_org_id: orgId, p_event_id: eventId, p_entry_ids: entryIds, p_settlement: settlement },
    handlers,
  );

export const confirmFinal = ({ orgId, matchId, expectedPlacements }, handlers) =>
  submit(
    LIGA_OPERATIONS.confirmFinal,
    { p_org_id: orgId, p_match_id: matchId, p_expected_placements: expectedPlacements },
    handlers,
  );

export const undoFinal = ({ orgId, eventId }, handlers) =>
  submit(LIGA_OPERATIONS.undoFinal, { p_org_id: orgId, p_event_id: eventId }, handlers);

// What is still queued, as the screen needs it: per match, the queued counts (stage:cup -> votes) so a tap made on a bad
// connection shows at once, and whether a decision is waiting. The screen shows server counts with these laid over.
export async function pendingSnapshot() {
  const ops = await listAllOperations();
  const matches = new Map();
  const forMatch = (id) => {
    if (!matches.has(id))
      matches.set(id, {
        counts: new Map(),
        judge: null,
        decisionQueued: false,
        reopenQueued: false,
      });
    return matches.get(id);
  };
  let startQueued = false;
  for (const op of ops) {
    const p = op.payload ?? {};
    if (op.type === LIGA_OPERATIONS.start) startQueued = true;
    else if (op.type === LIGA_OPERATIONS.setVotes)
      forMatch(p.p_match_id).counts.set(`${p.p_stage}:${p.p_cup_entry_id}`, p.p_votes);
    else if (op.type === LIGA_OPERATIONS.judgeVote) forMatch(p.p_match_id).judge = p.p_entry_id;
    else if (op.type === LIGA_OPERATIONS.confirm || op.type === LIGA_OPERATIONS.confirmFinal)
      forMatch(p.p_match_id).decisionQueued = true;
    else if (op.type === LIGA_OPERATIONS.reopen) forMatch(p.p_match_id).reopenQueued = true;
  }
  return { matches, startQueued, signature: ops.map((o) => o.id).join(',') };
}

// Lay the queued counts over a match so the screen shows the organiser's latest taps.
export function withPending(match, pending) {
  if (!pending) return match;
  const counts = { ...match.counts };
  const revoteCounts = { ...match.revoteCounts };
  for (const [key, votes] of pending.counts) {
    const [stage, cup] = key.split(':');
    const target = stage === 'first' ? counts : revoteCounts;
    if (votes > 0) target[cup] = votes;
    else delete target[cup];
  }
  return { ...match, counts, revoteCounts, judgeVote: pending.judge ?? match.judgeVote };
}
