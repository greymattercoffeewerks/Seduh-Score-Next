// The one shared outbox handler map for Liga Seduh, and the human labels for its operation types. Same role as
// formats/throwdown/outboxHandlers.js: main.js merges this map with the other formats' so a flush never meets an operation
// type with no handler.
import { dataHandlers, ligaOperationLabels } from './data.js';
import { publishLigaLiveSessionHandlers, LIGA_LIVE_OPERATION } from './liveSession.js';

export const ligaOutboxHandlers = (client) => ({
  ...dataHandlers(client),
  ...publishLigaLiveSessionHandlers(client),
});
export const ligaLabels = {
  ...ligaOperationLabels,
  [LIGA_LIVE_OPERATION]: 'updating the live display',
};
export { ligaLabels as ligaOperationLabels };
