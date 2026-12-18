// Builds the payload core/publicResults.js's publish_event_results stores for a BTC event, from data every other BTC
// screen already reads (the seed order, the preliminary points and times, the bracket and its confirmed scores). Pure:
// no reads, no clock. Throwdown's resultsPublishing.js is the worked example.
//
// The server stays the only authority on results. Nothing here decides who won or who qualified: the champion,
// runner-up and any third-place match winner come from derivePodium, the knockout teams are the
// teams in the bracket's slots, and everyone else keeps the database's own seed order (btc_seeding_order, cutData.js).
// A published row is a snapshot the organiser chose to make, not a second source of truth.
//
// The payload keeps the keys the archive, the Seduh ID feed and the printable sheet already know (format, eventName,
// city, venue, eventDate, competitors, podium, standings, notListed). A BTC row names a TEAM and its country (sent as
// `cafe`, the key every format shares), so the feed, which only matches names against an event's person entries,
// finds nobody to link and creates no identity from a BTC publish. BTC rows add `points`, `round1`, `round2` and
// `timeSecs` (the two preliminary finish times added up, the committee's tie rule), which the sheet prints.
//
// Places 3 and 4 come from the third-place match when played, otherwise from semi-final totals.
// Quarter-final losers take 5th to 8th. The rest follow preliminary order from ninth.
import { countryName } from '../../core/country.js';
import { placeTiers } from '../../core/knockoutPlacing.js';
import { deriveCutRows, lockedSeedsFromBracket, rankCutRows } from './cutData.js';
import { derivePodium } from './podium.js';
import { KNOCKOUT_PLACES } from './words.js';

export const DEFAULT_PUBLISH_SCOPE = 'full';

export const PUBLISH_NOTICE =
  'Every team’s name, country, place, points and combined preliminary time will be public. Judges’ names, scores per cup and ' +
  'individual people’s names are never published, and publishing does not create anyone’s Seduh ID.';

// Why the event cannot be published yet, or null. Only a finished event is published: the knockout drawn and a complete
// podium (the final and any scheduled 3rd place match decided).
export function publishBlocker({ bracketEntries, podium }) {
  if (!Array.isArray(bracketEntries) || bracketEntries.length === 0) return 'no_bracket';
  if (!podium?.complete) return 'podium_pending';
  return null;
}

export const BLOCKER_WORDS = Object.freeze({
  no_bracket:
    'The knockout has not been drawn yet. Results can be published once the podium is decided.',
  podium_pending:
    'The podium is not decided yet. Results can be published once the final and any scheduled 3rd place match are confirmed.',
});

const REACHED = Object.freeze({
  champion: 'Champion',
  runnerUp: '1st runner-up',
  third: '3rd place',
  fourth: '4th place',
  quarterfinal: 'Quarter-final',
  preliminary: 'Preliminary',
});

const teamsOfEntry = (entry, scoreByMatch) => {
  const score = entry.slot.match_id ? scoreByMatch.get(entry.slot.match_id) : null;
  return [entry.slot.team1_id, entry.slot.team2_id, score?.team1_id, score?.team2_id].filter(
    Boolean,
  );
};

// Use each team's own confirmed, bonus-inclusive team1_total or team2_total.
// Match by team id, independent of slot order. Incomplete totals leave the tier shared.
function scoreTier(ids, entries, scoreByMatch) {
  const totals = new Map();
  for (const { slot } of entries) {
    const score = scoreByMatch.get(slot.match_id);
    if (score?.status !== 'confirmed') continue;
    if (score.team1_total != null) totals.set(score.team1_id, Number(score.team1_total));
    if (score.team2_total != null) totals.set(score.team2_id, Number(score.team2_total));
  }
  const scoreOf = (id) => totals.get(id);
  return ids.length && ids.every((id) => Number.isFinite(scoreOf(id))) ? { ids, scoreOf } : ids;
}

// `teams`: btc_teams rows (id, name, country_code). `seedingRows`: fetchSeedingOrder. `matches`, `scores`, `times`:
// loadCutExtras' reads (the preliminary points and finish times). `bracketEntries`: fetchBracket. `bracketScores`:
// fetchBracketScores. Throws when the event is not ready: callers check publishBlocker first.
export function buildBtcPayload({
  event,
  teams,
  seedingRows,
  matches = null,
  scores = null,
  times = null,
  bracketEntries,
  bracketScores,
  scope = DEFAULT_PUBLISH_SCOPE,
}) {
  const podium = derivePodium({ entries: bracketEntries, scores: bracketScores, teams });
  const blocker = publishBlocker({ bracketEntries, podium });
  if (blocker) throw new Error(`BTC results are not ready to publish: ${blocker}`);

  const scoreByMatch = new Map(bracketScores.map((s) => [s.match_id, s]));
  const cutRows = deriveCutRows({
    teams,
    seedingRows,
    matches,
    scores,
    times,
    lockedSeeds: lockedSeedsFromBracket(bracketEntries),
  }).filter((row) => row.seed !== null);
  const preliminaryPosition = new Map(rankCutRows(cutRows).map((r) => [r.item.teamId, r.position]));

  const placeOfKey = Object.fromEntries(podium.places.map((p) => [p.key, p]));

  const thirdEntry = bracketEntries.find((e) => e.slot.round === 'third_place');
  const semis = bracketEntries.filter((e) => e.slot.round === 'semifinal');
  const quarters = bracketEntries.filter((e) => e.slot.round === 'quarterfinal');
  const finalists = [placeOfKey.champion.teamId, placeOfKey.runnerUp.teamId];
  const tiers = finalists.map((id) => [id]);
  const roundByTeam = new Map([
    [finalists[0], REACHED.champion],
    [finalists[1], REACHED.runnerUp],
  ]);
  const teamsIn = (entries) => new Set(entries.flatMap((e) => teamsOfEntry(e, scoreByMatch)));
  const inSemis = teamsIn(semis);
  let semifinalRanked;
  if (thirdEntry) {
    const third = placeOfKey.third.teamId;
    const fourth = teamsOfEntry(thirdEntry, scoreByMatch).find(
      (id) => id !== third && !roundByTeam.has(id),
    );
    roundByTeam.set(third, REACHED.third);
    if (fourth) roundByTeam.set(fourth, REACHED.fourth);
    tiers.push([third], [fourth ?? null]);
  } else {
    // The final identifies who advanced even if a semi-final score is unavailable.
    const losers = [...inSemis].filter((id) => !roundByTeam.has(id));
    if (losers.length !== 2)
      throw new Error('BTC results are not ready to publish: podium_pending');
    const tier = scoreTier(losers, semis, scoreByMatch);
    semifinalRanked = !Array.isArray(tier);
    tiers.push(tier);
  }
  const quarterLosers = [...teamsIn(quarters)].filter(
    (id) => !inSemis.has(id) && !roundByTeam.has(id),
  );
  for (const id of quarterLosers) roundByTeam.set(id, REACHED.quarterfinal);
  const quarterTier = scoreTier(quarterLosers, quarters, scoreByMatch);
  const quarterfinalRanked = !Array.isArray(quarterTier);
  tiers.push(quarterTier);
  const placedBy = new Map();
  for (const { id, place } of placeTiers(tiers)) {
    if (!id) continue;
    // Only the semi-final losers have a round label determined by their resulting place.
    const round = roundByTeam.get(id) ?? (place === 3 ? REACHED.third : REACHED.fourth);
    placedBy.set(id, { place, round });
  }

  const rows = cutRows.map((row) => {
    const placed = placedBy.get(row.teamId);
    const sumSecs = row.evidence?.sumSecs;
    return {
      place:
        placed?.place ?? Math.max(preliminaryPosition.get(row.teamId) ?? 0, KNOCKOUT_PLACES + 1),
      name: row.team.name,
      cafe: countryName(row.team.country_code ?? null) ?? null,
      round: placed?.round ?? REACHED.preliminary,
      points: row.totalPoints,
      round1: row.round1,
      round2: row.round2,
      timeSecs: typeof sumSecs === 'number' ? sumSecs : null,
      teamId: row.teamId,
    };
  });
  // Placed teams first (by place), then the rest in the database's preliminary order (already the row order).
  rows.sort((a, b) => a.place - b.place);

  const publicRow = (row) => ({
    place: row.place,
    name: row.name,
    cafe: row.cafe,
    round: row.round,
    points: row.points,
    round1: row.round1,
    round2: row.round2,
    timeSecs: row.timeSecs,
  });
  // The champion's total first, as the live surfaces say it (words.js finalScoreLine).
  const finalScore = (() => {
    const finalEntry = bracketEntries.find((e) => e.slot.round === 'final');
    const score = finalEntry?.slot.match_id ? scoreByMatch.get(finalEntry.slot.match_id) : null;
    if (!score) return null;
    const totals = [Number(score.team1_total), Number(score.team2_total)];
    const championIsTeam2 = placeOfKey.champion?.teamId === score.team2_id;
    return (championIsTeam2 ? totals.reverse() : totals).map((total) => ({ score: total }));
  })();

  const payload = {
    format: event.format,
    eventName: event.name,
    city: event.city ?? null,
    venue: event.venue ?? null,
    eventDate: event.event_date ?? null,
    competitors: teams.length,
    rounds: 2,
    quarterfinalRanked,
    podium: rows
      .filter((row) => row.place <= 3)
      .map((row) => {
        const podiumRank = row.place; // read back off the bracket for display, not a second ranking
        return { rank: podiumRank, name: row.name, cafe: row.cafe };
      }),
  };
  if (!thirdEntry) {
    if (![1, 2, 3].every((rank) => payload.podium.some((row) => row.rank === rank))) {
      throw new Error('BTC results are not ready to publish: podium_pending');
    }
    payload.semifinalRanked = semifinalRanked;
  }
  if (finalScore) payload.finalScore = finalScore;
  if (scope === 'full') {
    payload.standings = rows.map(publicRow);
    const notListed = teams.length - rows.length;
    if (notListed > 0) payload.notListed = notListed;
  }
  return payload;
}

export function describePublishError(err) {
  const text = `${err?.message ?? ''} ${err?.details ?? ''}`;
  if (/test event/i.test(text)) {
    return 'This is a test event, and test events are never published. Create a real event to publish results.';
  }
  if (/not found/i.test(text)) return 'That event could not be found for publishing.';
  return 'Something went wrong publishing that — check your connection and try again.';
}
