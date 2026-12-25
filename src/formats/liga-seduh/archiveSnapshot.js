// The Liga Seduh archive snapshot: what the organiser's browser stages for the database's archive tick to publish about 24 hours
// after a Community event ends (core/archiveStaging.js). The SAME payload the manual "Publish results" button sends, podium
// scope, built by buildLigaPayload, so nothing here decides who won. The database whitelists it again and refuses it when stale.
import { findEvent } from '../../core/events.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { registerArchiveSnapshotBuilder } from '../../core/archiveStaging.js';
import { loadLiga } from './data.js';
import { buildLigaPayload, publishBlocker } from './resultsPublishing.js';

const MAX_PODIUM_ROWS = 8;

// null when there is nothing to stage: a test event, or a Final that is not confirmed yet (the tick then publishes a stub).
export async function buildArchiveSnapshot(intent, client = getSupabase()) {
  const event = await findEvent(intent.eventId, client);
  if (event.is_test) return null;
  const data = await loadLiga(intent.eventId, client);
  if (publishBlocker(data)) return null;
  const payload = buildLigaPayload({ event, data, scope: 'podium' });
  if (payload.podium.length === 0 || payload.podium.length > MAX_PODIUM_ROWS) return null;
  return payload;
}

registerArchiveSnapshotBuilder('liga_seduh', buildArchiveSnapshot);
