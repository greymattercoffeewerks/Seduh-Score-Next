// What each brewer chose to bring to a match: the brewer type ("UFO", "V60") and the filter ("Abaca"). Pure: no clock,
// network, storage or DOM.
//
// Liga is no-holds-barred: any brewer, any filter, never assigned or limited, and free to change every match. So these are
// FREE TEXT notes. The suggestions below only save typing; nothing is checked against them and anything else is accepted.
// The note never changes a vote, a point or the table. The database stores the same trimmed text (liga_set_brought, at most
// BROUGHT_MAX characters each, a blank clears it); this module is the one place the screen cleans and compares it.
import { resolveMatch } from './resolveMatch.js';

export const BROUGHT_MAX = 40;

export const BREWER_SUGGESTIONS = Object.freeze([
  'V60',
  'AeroPress',
  'UFO',
  'Kalita Wave',
  'Chemex',
  'Origami',
  'Orea',
  'April',
  'Clever Dripper',
  'French press',
  'Moka pot',
  'Espresso',
]);

export const FILTER_SUGGESTIONS = Object.freeze([
  'Paper',
  'Abaca',
  'Bleached paper',
  'Unbleached paper',
  'Metal',
  'Cloth',
  'Wave paper',
  'No filter',
]);

// What the person typed, as it will be stored: trimmed, inner runs of spaces collapsed, cut to BROUGHT_MAX; blank is null.
export function cleanBrought(text) {
  const t = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, BROUGHT_MAX)
    .trim();
  return t === '' ? null : t;
}

// The line shown under a note box as it fills up, so the 40-character limit is never a silent cut: nothing until the end is
// near, then "36 of 40", then a plain "40 of 40: that is the limit" (what is typed or pasted past that is not kept).
export const HINT_FROM = 30;
export function limitHint(length) {
  if (length >= BROUGHT_MAX) return `${BROUGHT_MAX} of ${BROUGHT_MAX}: that is the limit`;
  if (length >= HINT_FROM) return `${length} of ${BROUGHT_MAX}`;
  return '';
}

// Two notes are the same when they differ only by case and spacing ("V60" and " v60 ").
export const broughtKey = (text) => (cleanBrought(text) ?? '').toLowerCase();

// The notes on one match, by brewer: { [entryId]: { brewer: string|null, filter: string|null } }, only for brewers with a note.
export function broughtOf(match) {
  const out = {};
  for (const id of match.brewerIds ?? []) {
    const brewer = cleanBrought(match.devices?.[id]);
    const filter = cleanBrought(match.filters?.[id]);
    if (brewer || filter) out[id] = { brewer, filter };
  }
  return out;
}

// "UFO · Abaca", "UFO", "Abaca" or null.
export function broughtLine(note) {
  return [note?.brewer, note?.filter].filter(Boolean).join(' · ') || null;
}

// How what people brought did, over the CONFIRMED regular matches (the Final is its own thing and is left out, like the
// league table). A brewer who did not come to a match has no seat in its result and is not counted for it.
//   { brewers: [{ label, played, wins, points }], filters: [...], noted, seats }
// `label` is the first spelling met; groups sort by points per match played, then by name. `noted` is how many played seats
// have a note of that kind, `seats` how many played seats there are, so the screen can say "5 of 12 noted".
export function summariseBrought(matches) {
  const groups = { brewers: new Map(), filters: new Map() };
  let seats = 0;
  let noted = 0;
  const add = (map, text, played, win, points) => {
    const key = broughtKey(text);
    if (!key) return;
    const g = map.get(key) ?? { label: cleanBrought(text), played: 0, wins: 0, points: 0 };
    g.played += played;
    g.wins += win;
    g.points += points;
    map.set(key, g);
  };
  for (const m of matches) {
    if (m.isFinal || !m.confirmed || m.type === 'rest') continue;
    const result = resolveMatch(m);
    if (!result) continue;
    const notes = broughtOf(m);
    for (const id of result.placements) {
      seats += 1;
      const win = result.placements[0] === id ? 1 : 0;
      const points = result.points[id] ?? 0;
      const note = notes[id];
      if (note?.brewer || note?.filter) noted += 1;
      add(groups.brewers, note?.brewer, 1, win, points);
      add(groups.filters, note?.filter, 1, win, points);
    }
  }
  const order = (a, b) =>
    b.points / b.played - a.points / a.played || b.wins - a.wins || a.label.localeCompare(b.label);
  return {
    brewers: [...groups.brewers.values()].sort(order),
    filters: [...groups.filters.values()].sort(order),
    noted,
    seats,
  };
}
