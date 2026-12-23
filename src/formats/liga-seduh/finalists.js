// Who plays the Liga Seduh Final, pure. The table is cut at `size` (3). Brewers clearly inside the cut are LOCKED IN; if a
// group of brewers level on every table key straddles the cut, only that group is contested and the organiser picks the
// remaining places from it, then records how (a tie settlement). The legacy picker offered only the group level with 3rd
// but demanded three ticks, so a 3rd/4th tie could never be confirmed and a 2nd-4th tie dropped 1st place.
// Withdrawn brewers never reach the Final: the next brewer in the table takes the place.

import { rank } from '../../core/ranking.js';
import { computeAdvancement } from '../../core/advancement.js';
import { byTable } from './standings.js';

export const SETTLEMENT_METHODS = Object.freeze([
  'rock_paper_scissors',
  'coin_toss',
  'play_off',
  'organiser_call',
  'other',
]);
export const FINAL_SIZE = 3;

// rows: derived standings (deriveStandings). Returns { locked: [ids], contested: [ids], places, settled, short }.
export function pickFinalists(rows, { size = FINAL_SIZE } = {}) {
  // The cut is core/advancement's: whole groups of brewers level on every table key advance while they fit, and the one
  // group that straddles the cut is contested.
  const ranked = rank(
    rows.filter((r) => !r.withdrawn),
    byTable,
  );
  const { advancing, tiedAtBorder } = computeAdvancement(ranked, size);
  const locked = advancing.map((e) => e.item.id);
  if (tiedAtBorder.length)
    return {
      locked,
      contested: tiedAtBorder.map((e) => e.item.id),
      places: size - locked.length,
      settled: false,
      short: false,
    };
  return { locked, contested: [], places: 0, settled: true, short: locked.length < size };
}

// A tie settlement must name the contested group, exactly `places` of them going through, a known method, and who
// recorded it. Returns a list of problems; empty means valid. The database repeats this check.
export function validateSettlement(pick, settlement) {
  const problems = [];
  const contested = new Set(pick.contested);
  if (pick.settled) problems.push('nothing to settle');
  if (!SETTLEMENT_METHODS.includes(settlement?.method)) problems.push('unknown method');
  const through = settlement?.wentThrough || [];
  if (through.length !== pick.places) problems.push(`exactly ${pick.places} must go through`);
  if (new Set(through).size !== through.length) problems.push('a brewer is named twice');
  if (through.some((id) => !contested.has(id))) problems.push('someone who was not level is named');
  if (!settlement?.recordedBy) problems.push('who recorded it is missing');
  return problems;
}

// The Final field: locked brewers plus the settled ones, in table order.
export function finalField(rows, pick, settlement) {
  const ids = new Set([...pick.locked, ...(settlement?.wentThrough || [])]);
  return rows
    .filter((r) => ids.has(r.id))
    .sort(byTable)
    .map((r) => r.id);
}
