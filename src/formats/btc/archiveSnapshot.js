// The BTC archive snapshot: what the organiser's browser stages for the database's archive tick to publish about 24 hours after
// a Community event ends (core/archiveStaging.js). The SAME payload the manual "Publish results" button sends, podium scope,
// built by loadBtcPayload (buildBtcPayload), so nothing here decides who won. The database whitelists it again and refuses it
// when stale. Only team names and places leave: the whitelist drops standings, judges and per-cup scores.
import { getSupabase } from '../../core/supabaseClient.js';
import { registerArchiveSnapshotBuilder } from '../../core/archiveStaging.js';
import { loadBtcPayload } from './publishCard.js';

const MAX_PODIUM_ROWS = 8; // app.archive_snapshot_payload's own limit

// null when there is nothing to stage: a test event, a knockout not drawn, or a podium still open.
export async function buildArchiveSnapshot(intent, client = getSupabase()) {
  const { blocker, payload, event } = await loadBtcPayload(intent.eventId, client, 'podium');
  if (event?.is_test || blocker || !payload) return null;
  if (!Array.isArray(payload.podium) || payload.podium.length === 0) return null;
  return payload.podium.length > MAX_PODIUM_ROWS ? null : payload;
}

registerArchiveSnapshotBuilder('btc', buildArchiveSnapshot);
