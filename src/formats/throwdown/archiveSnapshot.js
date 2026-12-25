// The Throwdown archive snapshot: what the organiser's browser stages for the database's archive tick to publish about 24 hours
// after a Community event ends (core/archiveStaging.js, the same machinery Cup Taster uses). It is the SAME payload the manual
// "Publish results" button sends, podium scope, built by the same reviewed code (buildThrowdownPayload), so nothing here decides
// who won. The database whitelists it again (stage time and publish time) and refuses it when stale.
import { findEvent } from '../../core/events.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { registerArchiveSnapshotBuilder } from '../../core/archiveStaging.js';
import { loadThrowdown } from './data.js';
import { buildThrowdownPayload, publishBlocker } from './resultsPublishing.js';

const MAX_PODIUM_ROWS = 8; // app.archive_snapshot_payload's own limit

// The snapshot for an intent ({ orgId, eventId }), or null when there is nothing to stage: a test event, or one that has no
// champion yet or whose 3rd place match is still open (the tick then publishes a named-only stub).
export async function buildArchiveSnapshot(intent, client = getSupabase()) {
  const event = await findEvent(intent.eventId, client);
  if (event.is_test) return null;
  const fresh = await loadThrowdown(intent.eventId, client);
  if (publishBlocker(fresh.bracket)) return null;
  const payload = buildThrowdownPayload({
    event,
    bracket: fresh.bracket,
    entries: fresh.entries,
    scope: 'podium',
  });
  if (payload.podium.length === 0 || payload.podium.length > MAX_PODIUM_ROWS) return null;
  return payload;
}

registerArchiveSnapshotBuilder('throwdown', buildArchiveSnapshot);
