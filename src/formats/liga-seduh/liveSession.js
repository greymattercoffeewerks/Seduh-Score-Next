// Liga Seduh's live-session payload and the publish that sends it, built like Throwdown's (formats/throwdown/liveSession.js):
// the audience surfaces read ONE live_sessions row per organisation, so every change the room should see ends in a publish
// (core/publishIntent.js: an intent is queued first so an offline device still queues it, and the payload is built at flush
// time from fresh rows).
//
// `assembleLigaPayload` is PURE and public: brewer names, places and points only. A match's places and points appear only
// once it is CONFIRMED (a live tally would show the room a result before it is final), and vote counts never appear at all
// (decided 22 Dec: points only). It uses the SAME modules as the organiser's screen (standings, finalists, resolveMatch), so
// the room can never disagree with the console.
//
// Payload: { eventName, phase: 'setup' | 'live' | 'complete', brewers, rounds: { current, total },
//   table: [{ position, name, points, wins, played, withdrawn, level }],
//   cut: { contested: [name], places, settled: { method, through: [name] } | null } | null,
//   nowPlaying: [match], recent: [match + round],
//   final: { finalists: [name], judges: [name], decided } | null, champion: { name, runnerUp, thirdPlace } | null }
// match: { id, round, number, kind: 'triad' | 'duo' | 'walkover' | 'rest', decided, brewers: [name],
//   places: [{ name, place, points }] | null, absent: name | null }
import { getSupabase } from '../../core/supabaseClient.js';
import { findEvent } from '../../core/events.js';
import { findActiveLiveEventId } from '../../core/publish.js';
import {
  publishIntentHandler,
  submitPublishIntent,
  enqueuePublishIntent,
} from '../../core/publishIntent.js';
import { loadLiga } from './data.js';
import { resolveMatch } from './resolveMatch.js';
import { deriveStandings } from './standings.js';
import { pickFinalists } from './finalists.js';

export const LIGA_LIVE_OPERATION = 'publish_liga_live_session';
const RECENT_LIMIT = 3;

export function assembleLigaPayload({
  event,
  entries = [],
  brewers = [],
  matches = [],
  judges = [],
  settlements = [],
}) {
  const names = new Map(entries.map((e) => [e.id, e.display_name]));
  const nameOf = (id) => names.get(id) ?? 'Unknown';
  const regular = matches.filter((m) => !m.isFinal);
  const finalMatch = matches.find((m) => m.isFinal) ?? null;

  const rows = deriveStandings(
    brewers.map((b) => ({ id: b.entry_id, withdrawnAfterRound: b.withdrawn_after_round })),
    regular,
  );
  const played = regular.filter((m) => m.type !== 'rest');
  const allDone = played.length > 0 && played.every((m) => m.confirmed);
  const pick = pickFinalists(rows);
  const tie = settlements[0] ?? null;
  const level = new Set(allDone && !pick.settled ? pick.contested : (tie?.tied_entry_ids ?? []));

  const publicMatch = (m) => {
    // A venue display must not go dark on one bad row: a match that cannot be resolved reads "Being decided" here, and the
    // organiser's own screen (and the database, which refuses it) say why.
    let result = null;
    try {
      result = m.confirmed && m.type !== 'rest' ? resolveMatch(m) : null;
    } catch {
      result = null;
    }
    const present = m.absentId ? m.brewerIds.filter((id) => id !== m.absentId) : m.brewerIds;
    return {
      id: m.id,
      round: m.round,
      number: m.position,
      kind: m.type,
      decided: Boolean(result) || m.type === 'rest',
      brewers: m.type === 'walkover' ? m.brewerIds.map(nameOf) : present.map(nameOf),
      places: result
        ? result.placements.map((id, i) => ({
            name: nameOf(id),
            place: i + 1,
            points: result.points[id],
          }))
        : null,
      absent: m.absentId
        ? nameOf(m.absentId)
        : m.type === 'walkover'
          ? nameOf(m.brewerIds[1])
          : null,
    };
  };

  const roundNumbers = [...new Set(regular.map((m) => m.round))].sort((a, b) => a - b);
  const current =
    roundNumbers.find((r) =>
      regular.some((m) => m.round === r && m.type !== 'rest' && !m.confirmed),
    ) ??
    roundNumbers.at(-1) ??
    null;
  const nowPlaying = regular.filter((m) => m.round === current).map(publicMatch);
  const recent = [...regular]
    .filter((m) => m.confirmed && m.type !== 'rest')
    .sort((a, b) => b.round - a.round || b.position - a.position)
    .slice(0, RECENT_LIMIT)
    .map(publicMatch);

  let finalResult = null;
  try {
    finalResult = finalMatch?.confirmed ? resolveMatch(finalMatch) : null;
  } catch {
    finalResult = null;
  }
  let finalists = [];
  if (finalMatch) finalists = finalMatch.brewerIds.map(nameOf);
  else if (allDone) {
    const through = new Set([...pick.locked, ...(tie?.through_entry_ids ?? [])]);
    finalists = rows.filter((r) => through.has(r.id)).map((r) => r.name ?? nameOf(r.id));
  }
  const settled = tie
    ? {
        method: tie.method,
        through: (tie.through_entry_ids ?? []).map(nameOf),
      }
    : null;

  let phase = 'setup';
  if (matches.length) phase = finalResult ? 'complete' : 'live';
  return {
    eventName: event?.name ?? null,
    phase,
    brewers: rows.filter((r) => !r.withdrawn).length,
    rounds: { current, total: roundNumbers.at(-1) ?? 0 },
    table: rows.map((r) => ({
      position: r.position,
      name: nameOf(r.id),
      points: r.points,
      wins: r.wins,
      played: r.played,
      withdrawn: r.withdrawn,
      level: level.has(r.id),
    })),
    cut:
      allDone && (!pick.settled || settled)
        ? { contested: [...level].map(nameOf), places: pick.places || tie?.places || 0, settled }
        : null,
    nowPlaying,
    recent,
    final: finalMatch
      ? {
          finalists,
          judges: judges.map((j) => j.name).filter(Boolean),
          decided: Boolean(finalResult),
        }
      : allDone && finalists.length
        ? {
            finalists,
            judges: judges.map((j) => j.name).filter(Boolean),
            decided: false,
            drawn: false,
          }
        : null,
    champion: finalResult
      ? {
          name: nameOf(finalResult.placements[0]),
          runnerUp: finalResult.placements[1] ? nameOf(finalResult.placements[1]) : null,
          thirdPlace: finalResult.placements[2] ? nameOf(finalResult.placements[2]) : null,
        }
      : null,
  };
}

async function buildLigaLivePayload(eventId, client = getSupabase()) {
  const [event, state] = await Promise.all([findEvent(eventId, client), loadLiga(eventId, client)]);
  return assembleLigaPayload({
    event,
    entries: state.entries,
    brewers: state.brewers,
    matches: state.matches,
    judges: state.judges,
    settlements: state.settlements,
  });
}

async function buildPayloadForIntent({ orgId, eventId, onlyIfLive }, client) {
  if (onlyIfLive && (await findActiveLiveEventId(orgId, client)) !== eventId) return null;
  return buildLigaLivePayload(eventId, client);
}

export function publishLigaLiveSessionHandlers(client) {
  return {
    [LIGA_LIVE_OPERATION]: publishIntentHandler(client, (intent) =>
      buildPayloadForIntent(intent, client),
    ),
  };
}

// `takeOver: true` puts this event on the organisation's venue screens (the organiser pressed "Show this event"); anything
// else republishes only if this event is already live.
function intentFor(event, takeOver) {
  if (typeof event?.is_test !== 'boolean') {
    throw new TypeError('Liga live publish: the event must carry an explicit boolean is_test');
  }
  return {
    orgId: event.org_id,
    eventId: event.id,
    format: 'liga_seduh',
    isTest: event.is_test,
    onlyIfLive: takeOver !== true,
  };
}

// Persists the live-publish intent WITHOUT flushing: for a caller that must have it durable before its own flush, so the
// publish queues behind the write it describes (data.js's after-enqueue hook). Never throws for a storage failure; says
// whether the intent really was queued, so a caller never skips its own fallback on the strength of a queue that failed.
export async function enqueueLigaLive({ event }) {
  try {
    await enqueuePublishIntent(LIGA_LIVE_OPERATION, intentFor(event, false));
    return true;
  } catch (error) {
    console.error('liga liveSession: could not queue the live-view publish', error);
    return false;
  }
}

export async function publishLigaLive({ event, takeOver }, handlers) {
  const intent = intentFor(event, takeOver);
  if (!handlers)
    throw new TypeError('publishLigaLive: the composed outbox handler map is required');
  try {
    await submitPublishIntent(LIGA_LIVE_OPERATION, intent, handlers);
  } catch (error) {
    console.error('liga liveSession: live-view publish failed (may still be queued)', error);
  }
}
