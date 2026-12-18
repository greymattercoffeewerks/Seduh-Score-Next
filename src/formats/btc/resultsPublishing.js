// Builds the payload core/publicResults.js's publish_event_results stores for a BTC event, from data every other BTC
// screen already reads (the seed order, the preliminary points and times, the bracket and its confirmed scores). Pure:
// no reads, no clock. Throwdown's resultsPublishing.js is the worked example.
//
// The server stays the only authority on results. Nothing here decides who won or who qualified: the champion,
// runner-up and 3rd place come from derivePodium (the same winner rule as the bracket), the knockout teams are the
// teams in the bracket's slots, and everyone else keeps the database's own seed order (btc_seeding_order, cutData.js).
// A published row is a snapshot the organiser chose to make, not a second source of truth.
//
// The payload keeps the keys the archive, the Seduh ID feed and the printable sheet already know (format, eventName,
// city, venue, eventDate, competitors, podium, standings, notListed). A BTC row names a TEAM and its country (sent as
// `cafe`, the key every format shares), so the feed, which only matches names against an event's person entries,
// finds nobody to link and creates no identity from a BTC publish. BTC rows add `points`, `round1`, `round2` and
// `timeSecs` (the two preliminary finish times added up, the committee's tie rule), which the sheet prints.
//
// PLACES. 1 champion, 2 runner-up, 3 the 3rd place winner, 4 its loser; quarter-final losers take
// 5th to 8th by their own match total; the rest follow the preliminary order after the eight (never above 9th).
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
// podium (the final and the 3rd place match decided).
export function publishBlocker({ bracketEntries, podium }) {
  if (!Array.isArray(bracketEntries) || bracketEntries.length === 0) return 'no_bracket';
  if (!podium?.complete) return 'podium_pending';
  return null;
}

export const BLOCKER_WORDS = Object.freeze({
  no_bracket:
    'The knockout has not been drawn yet. Results can be published once the podium is decided.',
  podium_pending:
    'The podium is not decided yet. Results can be published once the final and the 3rd place match are confirmed.',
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

  // Use each team's own bonus-inclusive team1_total or team2_total from its
  // confirmed quarter-final. Match by team id, independent of slot order.
  const quarters = bracketEntries.filter((e) => e.slot.round === 'quarterfinal');
  const quarterTotals = new Map();
  for (const { slot } of quarters) {
    const score = scoreByMatch.get(slot.match_id);
    if (score?.status !== 'confirmed') continue;
    if (score.team1_total != null) quarterTotals.set(score.team1_id, Number(score.team1_total));
    if (score.team2_total != null) quarterTotals.set(score.team2_id, Number(score.team2_total));
  }
  const scoreOf = (id) => quarterTotals.get(id);

  const thirdEntry = bracketEntries.find((e) => e.slot.round === 'third_place');
  const inSemis = new Set(
    bracketEntries
      .filter((e) => e.slot.round === 'semifinal' || e.slot.round === 'final')
      .flatMap((e) => teamsOfEntry(e, scoreByMatch)),
  );
  const tierDefs = [
    { round: REACHED.champion, ids: [placeOfKey.champion?.teamId] },
    { round: REACHED.runnerUp, ids: [placeOfKey.runnerUp?.teamId] },
    { round: REACHED.third, ids: [placeOfKey.third?.teamId] },
    {
      round: REACHED.fourth,
      ids: thirdEntry && placeOfKey.third?.teamId ? teamsOfEntry(thirdEntry, scoreByMatch) : [],
    },
    {
      round: REACHED.quarterfinal,
      ids: quarters.flatMap((e) => teamsOfEntry(e, scoreByMatch)).filter((id) => !inSemis.has(id)),
    },
  ];
  // Keep the first round for each team independently of how empty tiers are numbered.
  const roundByTeam = new Map();
  let quarterfinalRanked = false;
  const tiers = tierDefs.map(({ ids, round }, i) => {
    const members = ids.filter((id) => {
      if (!id || roundByTeam.has(id)) return false;
      roundByTeam.set(id, round);
      return true;
    });
    // Reserve places 1 to 4 even for a legacy bracket without a third-place match.
    if (i < 4 && !members.length) return [null];
    // Keep the shared tier for incomplete records rather than invent a missing score.
    if (
      round === REACHED.quarterfinal &&
      members.length &&
      members.every((id) => Number.isFinite(scoreOf(id)))
    ) {
      quarterfinalRanked = true;
      return { ids: members, scoreOf };
    }
    return members;
  });
  const placedBy = new Map(); // teamId → { place, round }
  for (const { id, place } of placeTiers(tiers)) {
    if (id) placedBy.set(id, { place, round: roundByTeam.get(id) });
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
