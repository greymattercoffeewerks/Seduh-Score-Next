// Composition root for the public Results archive. Static: no router, auth, or Supabase client of
// its own — see resultsScreen.js's own header comment for the full plan. `?sheet=<event id>` shows
// that event's printable results sheet (resultsSheet.js) instead of the archive.
import { installPreviewSamples } from './previewSamples.js';
import { mountResultsScreen } from './resultsScreen.js';
import { mountResultsSheet } from './resultsSheet.js';

const root = document.querySelector('#app');
const sheetEventId = new URLSearchParams(window.location.search).get('sheet');

// `?preview=<event id>`: an organiser's preview of a TEST event (formats/btc/publishCard.js left the payload in this
// browser's localStorage, minutes ago). Never read from the server; ignored when missing or old.
const previewEventId = new URLSearchParams(window.location.search).get('preview');
function readPreview(eventId) {
  try {
    const stored = JSON.parse(localStorage.getItem(`seduh-sheet-preview:${eventId}`));
    const fresh = typeof stored?.at === 'number' && Date.now() - stored.at < 60 * 60 * 1000;
    return fresh && stored.payload?.isTestPreview === true ? stored.payload : null;
  } catch {
    return null;
  }
}

function mount() {
  if (previewEventId) {
    const payload = readPreview(previewEventId);
    if (payload) mountResultsSheet(root, { eventId: previewEventId, previewPayload: payload });
    else mountResultsSheet(root, { eventId: previewEventId, previewMissing: true });
  } else if (sheetEventId) mountResultsSheet(root, { eventId: sheetEventId });
  else mountResultsScreen(root);
}

installPreviewSamples().finally(mount);
