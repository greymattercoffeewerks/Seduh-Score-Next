// What the Liga event dashboard reads, in one place, so runSheet.js stays pure. The reads the page cannot be drawn
// without (the event and everything `loadLiga` reads) throw; the one advisory read (how many writes are waiting on this
// device) fails to `null`, so a slow queue never stops an organiser opening their own event.
import { getSupabase } from '../../core/supabaseClient.js';
import { findEvent } from '../../core/events.js';
import { listPendingOperations } from '../../core/outbox.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../../core/timeout.js';
import { loadLiga, LIGA_OPERATIONS } from './data.js';

const LIGA_TYPES = new Set(Object.values(LIGA_OPERATIONS));

export async function countQueuedLigaOperations(listQueued = listPendingOperations) {
  const queued = await listQueued();
  return queued.filter((op) => LIGA_TYPES.has(op.type)).length;
}

/** @returns {Promise<object>} `{ eventId, event, ...loadLiga(), queuedCount }`; `queuedCount` is null if its read failed. */
export async function loadLigaDashboardData(
  eventId,
  { client = getSupabase(), listQueued = listPendingOperations } = {},
) {
  const queuedCount = raceTimeout(
    Promise.resolve().then(() => countQueuedLigaOperations(listQueued)),
    DEFAULT_LOAD_TIMEOUT_MS,
  ).catch(() => null);
  const [event, liga] = await raceTimeout(
    Promise.all([findEvent(eventId, client), loadLiga(eventId, client)]),
    DEFAULT_LOAD_TIMEOUT_MS,
  );
  return { eventId, event, ...liga, queuedCount: await queuedCount };
}
