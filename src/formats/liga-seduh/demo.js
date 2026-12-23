// Liga Seduh's demo wording and function names (the generic client and card are core/demoData.js).
import { callDemo } from '../../core/demoData.js';

export const DEMO_INTRO =
  'Load 8 made-up brewers with some matches already played: a clean vote, a sweep, a deadlock, a no-show and a tie at the cut, so you can see each one without typing anything.';
export const DEMO_WARNING =
  'Its brewers, draw, matches and votes will be erased. This cannot be undone.';

export const loadDemo = (orgId, eventId, client) =>
  callDemo('load_liga_demo', orgId, eventId, client);
export const clearDemo = async (orgId, eventId, client) => {
  await callDemo('clear_liga_demo', orgId, eventId, client);
};

// From the server's own reply: { competitors, decided, open }.
export function describeLoaded(reply = {}) {
  return `Demo loaded: ${reply.competitors ?? 8} brewers, ${reply.decided ?? 0} matches decided, ${reply.open ?? 0} open.`;
}
