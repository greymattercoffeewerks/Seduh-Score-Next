// What the draw looks like mid-event, pure: which rounds are still open, which pairs have already met, and the draw payload
// the database doors take for a change (a late arrival or a withdrawal changes only the open rounds). Matches are the
// organiser screen's shape (assembleMatches in data.js): { round (1-based), position, type, brewerIds, counts, confirmed }.
import { pairKey } from './schedule.js';

export const regularMatches = (matches) => matches.filter((m) => !m.isFinal);

// Rounds as arrays of groups, 0-based, in order.
export function roundsOf(matches) {
  const out = [];
  for (const m of regularMatches(matches).sort(
    (a, b) => a.round - b.round || a.position - b.position,
  )) {
    (out[m.round - 1] ??= []).push({ type: m.type, brewerIds: m.brewerIds });
  }
  return out.map((groups) => groups ?? []);
}

// A round is open (can still be redrawn) while none of its matches is confirmed and none has a vote counted.
const touched = (m) => m.confirmed || Object.keys(m.counts ?? {}).length > 0;
export function firstOpenRound(matches) {
  const rounds = new Map();
  for (const m of regularMatches(matches))
    rounds.set(m.round, (rounds.get(m.round) ?? false) || touched(m));
  const nums = [...rounds.keys()].sort((a, b) => a - b);
  const open = nums.find((n) => !rounds.get(n));
  return open === undefined ? null : open - 1; // 0-based; null when every round has been touched
}

export function playedPairsBefore(matches, round0) {
  const pairs = new Set();
  for (const m of regularMatches(matches)) {
    if (m.round - 1 >= round0 || m.type === 'rest') continue;
    const ids = m.brewerIds;
    for (let i = 0; i < ids.length; i += 1)
      for (let j = i + 1; j < ids.length; j += 1) pairs.add(pairKey(ids[i], ids[j]));
  }
  return [...pairs];
}

export function duoCountsBefore(matches, round0) {
  const counts = {};
  for (const m of regularMatches(matches))
    if (m.round - 1 < round0 && m.type === 'duo')
      for (const id of m.brewerIds) counts[id] = (counts[id] || 0) + 1;
  return counts;
}

// The payload for the database: rounds (an array of groups per round, as schedule.js makes them) from `startRound0` on.
export function toDrawPayload(rounds, startRound0 = 0) {
  return rounds.slice(startRound0).map((groups, i) => ({
    round: startRound0 + i + 1,
    groups: groups.map((g, p) => ({ position: p + 1, type: g.type, entry_ids: g.brewerIds })),
  }));
}

// The brewers in the draw that are still in (not withdrawn): who a late arrival is added to.
export function activeBrewerIds(brewers) {
  return brewers.filter((b) => b.withdrawn_after_round == null).map((b) => b.entry_id);
}
