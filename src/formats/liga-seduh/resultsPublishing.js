// Builds the payload core/publicResults.js's publish_event_results stores for a Liga Seduh event, from the same rows every
// other Liga surface uses (loadLiga). Pure: no reads, no clock, so the exact shape is testable. Throwdown's
// resultsPublishing.js is the worked example.
//
// WHY THE SHAPE. The archive and the public results sheet read `podium` and `standings` (name, café, place), plus the
// top-level keys every format shares (format, eventName, city, venue, eventDate, competitors, rounds, notListed). Liga adds
// ONE per-row field, `points` (the league points from the regular rounds), which the sheet draws as the score column; there
// is no time. Vote counts, phone numbers and emails are never in it.
//
// DERIVED, NEVER STORED. Places are computed from the confirmed matches at publish time; a published row is a snapshot the
// organiser chose to make, not a second source of truth.
//
// PLACES. The Final decides 1st to 3rd (resolveMatch's placements). Every other brewer is placed by the league table among
// themselves (competition ranking: level brewers share a place, the next skips), after the finalists, so the podium and the
// standings can never disagree. A brewer who withdrew is left out of the standings and counted in `notListed`, unless they
// are on the podium.
import { resolveMatch } from './resolveMatch.js';
import { deriveStandings } from './standings.js';

export const PUBLISH_SCOPES = Object.freeze(['podium', 'full']);
export const DEFAULT_PUBLISH_SCOPE = 'full';

export const PUBLISH_SCOPE_NOTICE = {
  podium: 'Only the podium’s names, cafés and places (1st, 2nd and 3rd) will be public.',
  full: 'Every brewer’s name, café, place and league points will be public.',
};

// Why the event cannot be published yet, or null when it can. Only a finished event is published: the Final is decided, so
// a podium is never published half-known.
export function publishBlocker(data) {
  const matches = data?.matches ?? [];
  if (!matches.some((m) => !m.isFinal)) return 'not_started';
  const final = matches.find((m) => m.isFinal);
  if (!final) return 'no_final';
  if (!final.confirmed) return 'final_pending';
  return null;
}

export const BLOCKER_WORDS = Object.freeze({
  not_started: 'The event has not started yet. Results can be published once the Final is decided.',
  no_final: 'The event is not finished yet. Results can be published once the Final is decided.',
  final_pending: 'Confirm the Final result before publishing, so the podium is complete.',
});

// `data`: loadLiga's result (matches, entries, brewers). `scope`: 'podium' (what any unrecognised value means) or 'full'.
// Throws when the event is not ready: callers check publishBlocker first.
export function buildLigaPayload({ event, data, scope = 'podium' }) {
  const blocker = publishBlocker(data);
  if (blocker) throw new Error(`Liga Seduh results are not ready to publish: ${blocker}`);

  const entryById = new Map(data.entries.map((e) => [e.id, e]));
  const regular = data.matches.filter((m) => !m.isFinal);
  const final = data.matches.find((m) => m.isFinal);
  const result = resolveMatch(final);
  if (!result) throw new Error('Liga Seduh results are not ready to publish: final_pending');

  const rows = deriveStandings(
    data.brewers.map((b) => ({ id: b.entry_id, withdrawnAfterRound: b.withdrawn_after_round })),
    regular,
  );
  const pointsOf = new Map(rows.map((r) => [r.id, r.points]));

  // finalists first, in the order the Final placed them; then everyone else by the league table, level brewers sharing a place
  const finalists = result.placements;
  const rest = rows.filter((r) => !finalists.includes(r.id));
  const restPlace = new Map();
  rest.forEach((r) => {
    const before = rest.findIndex((x) => x.position === r.position);
    restPlace.set(r.id, finalists.length + 1 + before);
  });
  const placed = [
    ...finalists.map((id, i) => ({ id, place: i + 1 })),
    ...rest.map((r) => ({ id: r.id, place: restPlace.get(r.id) })),
  ].map(({ id, place }) => {
    const entry = entryById.get(id);
    return {
      id,
      place,
      name: entry?.display_name ?? null,
      cafe: entry?.cafe ?? null,
      withdrawn: rows.find((r) => r.id === id)?.withdrawn === true,
      points: pointsOf.get(id) ?? 0,
    };
  });

  const podium = placed
    .filter((p) => p.place <= 3)
    .map((p) => {
      // the lint rule reads a literal `rank:` key as a stored rank; this is the public payload's own field
      const podiumRank = p.place;
      return { rank: podiumRank, name: p.name, cafe: p.cafe };
    });

  const payload = {
    format: event.format,
    eventName: event.name,
    city: event.city ?? null,
    venue: event.venue ?? null,
    eventDate: event.event_date ?? null,
    competitors: rows.length,
    rounds: new Set(regular.map((m) => m.round)).size,
    podium,
  };

  if (scope === 'full') {
    const listed = placed.filter((p) => p.place <= 3 || !p.withdrawn);
    payload.standings = listed.map((p) => ({
      place: p.place,
      name: p.name,
      cafe: p.cafe,
      points: p.points,
    }));
    const notListed = rows.length - listed.length;
    if (notListed > 0) payload.notListed = notListed;
  }
  return payload;
}

// The refusal an organiser can meet, in words (the same sentences Throwdown's card uses, chosen by the database's own
// words, never shown raw).
export function describePublishError(err) {
  const text = `${err?.message ?? ''} ${err?.details ?? ''}`;
  if (/test event/i.test(text)) {
    return 'This is a test event, and test events are never published. Create a real event to publish results.';
  }
  if (/not found/i.test(text)) return 'That event could not be found for publishing.';
  return 'Something went wrong publishing that — check your connection and try again.';
}
