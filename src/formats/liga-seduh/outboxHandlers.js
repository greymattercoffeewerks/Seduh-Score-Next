// The one shared outbox handler map for Liga Seduh, and the human labels for its operation types. Same role as
// formats/throwdown/outboxHandlers.js: main.js merges this map with the other formats' so a flush never meets an operation
// type with no handler.
import { dataHandlers, ligaOperationLabels as dataLabels } from './data.js';
import { publishLigaLiveSessionHandlers, LIGA_LIVE_OPERATION } from './liveSession.js';
import { archiveStagingDispatcher } from '../../core/archiveStaging.js';
import './archiveSnapshot.js'; // registers Liga Seduh's archive snapshot builder

export const ligaOutboxHandlers = (client) => ({
  ...dataHandlers(client),
  ...publishLigaLiveSessionHandlers(client),
  stage_archive_payload: archiveStagingDispatcher(client),
});
export const ligaOperationLabels = {
  ...dataLabels,
  [LIGA_LIVE_OPERATION]: 'updating the live display',
  stage_archive_payload: 'saving the results snapshot',
};
