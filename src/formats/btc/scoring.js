// BTC match scoring (Phase T-BTC.2, scoring sub-step). Each cup holds exactly 3
// tokens, split between the two teams: the scorer enters ONE number — team1's share
// (0-3) — and team2's share is always the balance (3 - team1). The one exception is a
// VOID cup (committee rule, 2026-11-18: both teams failed to submit, or both submitted the
// wrong cup): both teams get 0, and the bonuses are decided as usual. Judges are still
// assigned to the match, exactly 3, and shown on the scoring screen for the record,
// but no vote is attributed to one of them (design correction, 2026-09-22 — caught
// against the legacy Seduh Score UI before this shipped; see
// supabase/migrations/20260922100000_btc_cup_votes_per_cup_tokens.sql's header for
// the full account of what this superseded). Token totals and points are always
// derived, never persisted (root CLAUDE.md non-negotiable; scoring-auditor verifies).
//
// Write model, identical to cup-taster/scoring.js and for the same reason: taps
// accumulate in a local IndexedDB draft and are never written to the database
// one at a time. Confirming submits the WHOLE match as ONE operation through the
// outbox to the confirm_btc_match RPC, so a dropped connection can never leave a
// half-scored match behind.
//
// The scoring formula's authority is the btc_match_scores SQL view. computeScores
// below is a PREVIEW of it for the live totals panel; scoring.test.js pins both to
// the same fixture numbers as supabase/tests/014_btc_scoring.sql so they cannot
// silently drift apart.
import { cacheGet, cacheSet } from '../../core/db.js';
import {
  buildRpcHandler,
  enqueueOperation,
  flushOutbox,
  listAllOperations,
} from '../../core/outbox.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { formatDuration, parseDuration } from '../../core/duration.js';
import { clampElapsed } from '../../core/timeclamp.js';
export { roundLabel } from './roundNames.js';

// A match must still carry exactly 3 assigned judges before it can be confirmed —
// an on-the-record fact about who scored the match, not a per-vote attribution.
export const JUDGES_PER_MATCH = 3;
export const TOKENS_PER_CUP = 3;

// Mirrors app.btc_cups_for_round in SQL (server-side truth): 15 preliminary cups,
// 20 in every knockout round including third place.
export function cupsForRound(round) {
  return round === 'preliminary' ? 15 : 20;
}

// The finish-time limit, in seconds. A team that does not finish records the limit itself, and a longer typed
// time is capped to it. THE single place to change it: 10:00 for the preliminary round and 15:00 for every
// knockout round are the working answer to open question O6 (pending the committee).
export function maxTimeSecsForRound(round) {
  return round === 'preliminary' ? 600 : 900;
}

// What the finish-time box holds, judged for a round. Pure; the one place a typed time is read.
//   empty    nothing typed
//   invalid  not M:SS / MM:SS with seconds 00-59
//   zero     0:00 (a team that did not finish enters the limit, never zero)
//   ok       a valid time within the limit; `text` is the tidy form ("08:42" -> "8:42")
//   capped   a valid time over the limit; `text` is the limit, written the same way
// The cap is clampElapsed(), the project's single duration cap, never a second one here.
export function checkFinishTime(rawText, round) {
  const trimmed = typeof rawText === 'string' ? rawText.trim() : '';
  if (trimmed === '') return { status: 'empty', text: '', secs: null };
  const secs = parseDuration(trimmed);
  if (secs === null) return { status: 'invalid', text: trimmed, secs: null };
  if (secs === 0) return { status: 'zero', text: trimmed, secs: 0 };
  const limit = maxTimeSecsForRound(round);
  const { elapsed } = clampElapsed(secs, limit);
  return {
    status: secs > limit ? 'capped' : 'ok',
    text: formatDuration(elapsed),
    secs: elapsed,
  };
}

// The words under a finish-time box for a check result (null: nothing to say).
export function finishTimeMessage(result, round) {
  if (result.status === 'invalid') return 'Use minutes and seconds, like 8:42';
  if (result.status === 'zero') return 'Enter a time longer than 0:00';
  // Only a preliminary match needs the time; a knockout box may stay empty without a word.
  if (result.status === 'empty' && round === 'preliminary') return 'Enter a finish time, like 8:42';
  if (result.status === 'capped') {
    return `Capped at the ${formatDuration(maxTimeSecsForRound(round))} limit`;
  }
  return null;
}

// Which boxes stop a confirm: anything invalid or zero, and (preliminary only) an empty box. A knockout
// match keeps its times optional. `which` is 'team1' | 'team2'.
export function finishTimeProblems(draft, round) {
  const problems = [];
  for (const which of ['team1', 'team2']) {
    const { status } = checkFinishTime(draft.times[which], round);
    if (status === 'invalid' || status === 'zero') problems.push({ which, status });
    else if (status === 'empty' && round === 'preliminary') problems.push({ which, status });
  }
  return problems;
}

// `baseUpdatedAt` is the match version this draft was started from: it is what the
// server's optimistic-concurrency check must be given, NOT whatever the match happens
// to hold when the screen is next opened, or a draft built on an old version would
// sail through the check. `confirmOpId` is the outbox operation submitted for this
// draft, so a reload can tell "confirmed", "still queued" and "rejected" apart.
export function blankDraft() {
  return {
    votes: {}, // votes[cupNumber] = team1's token share, 0-3 (team2 = 3 - that, or 0 on a void cup)
    voids: {}, // voids[cupNumber] = true for a void cup (both teams 0); its votes entry is 0
    fastest: null, // 'team1' | 'team2' | null
    signature: { team1: false, team2: false },
    times: { team1: '', team2: '' },
    baseUpdatedAt: null,
    confirmOpId: null,
  };
}

// Immutable update. team1Tokens must be an integer 0-3; anything else is rejected
// rather than silently clamped, so a caller bug shows up immediately instead of
// quietly mis-scoring a cup.
export function withCupTokens(draft, cup, team1Tokens) {
  if (!Number.isInteger(team1Tokens) || team1Tokens < 0 || team1Tokens > TOKENS_PER_CUP) {
    throw new RangeError(`withCupTokens: team1Tokens must be 0-${TOKENS_PER_CUP}`);
  }
  // Scoring a cup with tokens makes it a normal cup again.
  const voids = { ...(draft.voids ?? {}) };
  delete voids[cup];
  return { ...draft, votes: { ...draft.votes, [cup]: team1Tokens }, voids };
}

// Immutable update: the cup is void (both teams 0). It counts as scored. Its token entry is 0, which is also what the
// database's check requires of a void cup.
export function withCupVoid(draft, cup) {
  return {
    ...draft,
    votes: { ...draft.votes, [cup]: 0 },
    voids: { ...(draft.voids ?? {}), [cup]: true },
  };
}

export function isCupVoid(draft, cup) {
  return draft.voids?.[cup] === true && draft.votes[cup] != null;
}

// Only a cup inside the round counts — matches the SQL view's own filter, so the
// two can never disagree about a stray value (e.g. left over from a round change).
function validCupEntries(draft, round) {
  const cups = cupsForRound(round);
  return Object.entries(draft.votes)
    .map(([cup, team1Tokens]) => [Number(cup), team1Tokens])
    .filter(([cup]) => cup >= 1 && cup <= cups);
}

// team2's share of one cup: the balance, or nothing on a void cup. THE one place the JS side derives it (mirrors
// `case when voided then 0 else 3 - team1_tokens end` in the SQL views).
export function team2Share(team1Tokens, voided) {
  return voided ? 0 : TOKENS_PER_CUP - team1Tokens;
}

// { team1, team2, voided } for one cup, or null if that cup has not been scored yet.
export function cupTokens(draft, cup, round) {
  const team1 = draft.votes[cup];
  if (team1 == null || cup < 1 || cup > cupsForRound(round)) return null;
  const voided = isCupVoid(draft, cup);
  return { team1: voided ? 0 : team1, team2: team2Share(team1, voided), voided };
}

// How many cups of the round are void.
export function voidCupCount(draft, round) {
  return validCupEntries(draft, round).filter(([cup]) => isCupVoid(draft, cup)).length;
}

export function missingCupCount(draft, round) {
  return cupsForRound(round) - validCupEntries(draft, round).length;
}

export function isMatchComplete(draft, judgeCount, round) {
  return judgeCount === JUDGES_PER_MATCH && missingCupCount(draft, round) === 0;
}

// The first cup (in order) with no score yet, or null once every cup has one.
export function firstMissingCup(draft, round) {
  const scored = new Set(validCupEntries(draft, round).map(([cup]) => cup));
  for (let cup = 1; cup <= cupsForRound(round); cup += 1) {
    if (!scored.has(cup)) return cup;
  }
  return null;
}

// One team's total, mirroring one half of the btc_match_scores view: cup tokens,
// +5 if strictly more tokens than the opponent (a tie awards nobody), +2 fastest, and
// +2 signature beverage outside the preliminary round.
function teamTotal(own, opponent, isFastest, hasSignature, knockout) {
  return own + (own > opponent ? 5 : 0) + (isFastest ? 2 : 0) + (knockout && hasSignature ? 2 : 0);
}

// PREVIEW of btc_match_scores (see the header).
export function computeScores(draft, round) {
  const entries = validCupEntries(draft, round);
  const team1Tokens = entries.reduce(
    (sum, [cup, team1]) => sum + (isCupVoid(draft, cup) ? 0 : team1),
    0,
  );
  const team2Tokens = entries.reduce(
    (sum, [cup, team1]) => sum + team2Share(team1, isCupVoid(draft, cup)),
    0,
  );
  const knockout = round !== 'preliminary';
  return {
    team1Tokens,
    team2Tokens,
    team1Total: teamTotal(
      team1Tokens,
      team2Tokens,
      draft.fastest === 'team1',
      draft.signature.team1,
      knockout,
    ),
    team2Total: teamTotal(
      team2Tokens,
      team1Tokens,
      draft.fastest === 'team2',
      draft.signature.team2,
      knockout,
    ),
  };
}

// The one place a confirm_btc_match payload is built. An unscored cup is OMITTED,
// never sent as some placeholder value: an incomplete payload is then simply short on
// cups, which the RPC's own strict-confirm count rejects with its friendly message,
// instead of tripping a raw constraint error.
export function buildConfirmParams(match, draft, round) {
  const knockout = round !== 'preliminary';
  return {
    // `voided` is sent only on a void cup, so a payload with no void cup is byte-for-byte what it was before.
    p_votes: validCupEntries(draft, round).map(([cup, team1Tokens]) =>
      isCupVoid(draft, cup)
        ? { cup_number: cup, team1_tokens: 0, voided: true }
        : { cup_number: cup, team1_tokens: team1Tokens },
    ),
    p_fastest_team_id:
      draft.fastest === 'team1'
        ? match.team1_id
        : draft.fastest === 'team2'
          ? match.team2_id
          : null,
    p_team1_signature: knockout && draft.signature.team1,
    p_team2_signature: knockout && draft.signature.team2,
    p_team1_time_note: finishTimeNote(draft.times.team1, round),
    p_team2_time_note: finishTimeNote(draft.times.team2, round),
  };
}

// The note that is sent: the tidy form of a valid time (capped to the limit), otherwise the trimmed text.
// A preliminary confirm with a missing or invalid time is stopped by the screen before it gets here.
function finishTimeNote(text, round) {
  return checkFinishTime(text, round).text;
}

function draftKey(matchId) {
  return `btc-scoring-draft:${matchId}`;
}

// null (not a blank draft) when nothing is stored, so a caller can tell "the
// organiser has an edit in progress" from "start from the confirmed record".
export async function loadDraft(matchId) {
  const stored = await cacheGet(draftKey(matchId));
  if (!stored || typeof stored !== 'object' || !stored.votes) return null;
  const base = blankDraft();
  return {
    votes: stored.votes,
    // A draft saved before the void cup existed has no `voids`: every cup in it is a normal one.
    voids: stored.voids && typeof stored.voids === 'object' ? stored.voids : {},
    fastest: stored.fastest ?? null,
    signature: { ...base.signature, ...stored.signature },
    times: { ...base.times, ...stored.times },
    baseUpdatedAt: stored.baseUpdatedAt ?? null,
    confirmOpId: stored.confirmOpId ?? null,
  };
}

export async function saveDraft(matchId, draft) {
  await cacheSet(draftKey(matchId), draft);
}

export async function clearDraft(matchId) {
  await cacheSet(draftKey(matchId), null);
}

// A confirmed match's recorded scores, in the same shape the draft uses, so the
// screen can show and edit either without caring which it was handed. Its base version
// is the match's own current version.
export async function loadConfirmedDraft(match, client = getSupabase()) {
  const { data: votes, error } = await client
    .from('btc_cup_votes')
    .select('*')
    .eq('match_id', match.id);
  if (error) throw error;
  const { data: bonuses, error: bonusError } = await client
    .from('btc_match_bonuses')
    .select('*')
    .eq('match_id', match.id)
    .maybeSingle();
  if (bonusError) throw bonusError;

  let draft = blankDraft();
  for (const row of votes) {
    draft = row.voided
      ? withCupVoid(draft, row.cup_number)
      : withCupTokens(draft, row.cup_number, row.team1_tokens);
  }
  return {
    ...draft,
    fastest:
      bonuses?.fastest_team_id === match.team1_id
        ? 'team1'
        : bonuses?.fastest_team_id === match.team2_id
          ? 'team2'
          : null,
    signature: {
      team1: Boolean(bonuses?.team1_signature_beverage),
      team2: Boolean(bonuses?.team2_signature_beverage),
    },
    times: { team1: match.team1_time_note ?? '', team2: match.team2_time_note ?? '' },
    baseUpdatedAt: match.updated_at,
  };
}

// Handler map a flush needs to process a queued confirm. Composed into the app-wide map
// by ./outboxHandlers.js (kept out of this file to avoid a circular import).
export function confirmHandlers(client) {
  return { confirm_btc_match: buildRpcHandler(client, 'confirm_btc_match') };
}

// Enqueue, then immediately try a flush. The outbox persists the operation before any
// network call, so it survives a crash the instant this resolves. The caller supplies the
// operation id (and should have saved it into the draft first) so a reload can always
// work out what became of this exact operation. Returns the operation id and the flush
// result; the flush result must NOT be treated as proof THIS confirm landed (the outbox is
// one shared FIFO queue): use wasOperationProcessed for that.
//
// `afterEnqueue`, when given, runs once the confirm is durably queued and BEFORE the flush. The scoring screen
// uses it to queue the live-display publish right behind the confirm: FIFO keeps it after the confirm, one
// flush sends both, and it exists even if the scorer leaves the screen or the tab dies before the flush
// returns. A failure in it is logged and never stops the confirm being flushed.
export async function submitConfirmMatch(
  match,
  orgId,
  expectedUpdatedAt,
  params,
  client = getSupabase(),
  handlers,
  operationId = crypto.randomUUID(),
  afterEnqueue,
) {
  await enqueueOperation('confirm_btc_match', {
    p_operation_id: operationId,
    p_org_id: orgId,
    p_match_id: match.id,
    p_expected_updated_at: expectedUpdatedAt,
    ...params,
  });
  try {
    await afterEnqueue?.();
  } catch (error) {
    console.error('btc scoring: the after-enqueue step failed; flushing the confirm anyway', error);
  }
  const result = await flushOutbox(handlers ?? confirmHandlers(client));
  return { operationId, result };
}

// A manual "try to sync now" for an operation left queued by an earlier attempt.
export function flushPending(client = getSupabase(), handlers) {
  return flushOutbox(handlers ?? confirmHandlers(client));
}

// Ground truth for "did THIS operation apply": the server's own idempotency ledger.
// Unlike comparing the match's updated_at, an unrelated write to the match (another
// queued operation, another device) cannot make this look like success or failure.
export async function wasOperationProcessed(operationId, client = getSupabase()) {
  const { data, error } = await client
    .from('processed_operations')
    .select('id')
    .eq('id', operationId)
    .maybeSingle();
  if (error) throw error;
  return data != null;
}

// Is this operation still waiting in the local outbox (not yet applied, not dropped)?
export async function isOperationQueued(operationId) {
  // Whoever owns it: this asks whether the write is still waiting at all, not whether it can run now.
  const pending = await listAllOperations();
  return pending.some((op) => op.payload?.p_operation_id === operationId);
}

// Only the RPC's own curated validation messages are shown. Anything else (a trigger's
// message naming columns, a raw database error) gets a generic sentence instead of
// leaking internals into the UI.
const CURATED_MESSAGES = [
  /^\d+ of \d+ cups are missing a score$/,
  /^cup numbers must be between \d+ and \d+ for a \w+ match$/,
  /^each cup's tokens must be between 0 and 3$/,
  /^a void cup cannot hold tokens$/,
  /^a finish time must be minutes and seconds, like \d+:\d\d$/,
  /^a preliminary finish time must be longer than 0:00 and no more than 10:00$/,
  /^the signature-beverage bonus does not apply in the preliminary round$/,
  /^match not found$/,
  /^match must have exactly \d+ judges \(has \d+\)$/,
];

// P0002 is the optimistic-concurrency conflict; P0001 is one of this RPC's own validation
// messages (or a trigger's, which gets the generic sentence below instead — the curated
// list can only ever match the RPC's own wording). Returns null for anything else so the
// caller falls through to core/errors' generic describeError.
export function describeConfirmError(err) {
  if (err?.code === 'P0002') {
    return 'This match was changed after you started scoring it. Discard your edits to load the latest scores, then enter your changes again.';
  }
  if (err?.code === 'P0001' && err.message) {
    const message = err.message.replace(/^confirm_btc_match: /, '');
    return CURATED_MESSAGES.some((pattern) => pattern.test(message))
      ? `Could not confirm: ${message}.`
      : 'This match could not be confirmed. Check the cup scores and try again.';
  }
  return null;
}
