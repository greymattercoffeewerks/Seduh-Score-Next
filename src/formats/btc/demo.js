// BTC demo data (client side of supabase/migrations/20261207100000_btc_load_demo_field.sql).
//
// One call loads a ready-made 20-team field into a TEST event, at one of three moments, replacing whatever
// the event held, so a presentation never means retyping names or scoring two rounds by hand:
//   roster             the 20 teams (ASEAN plus Hong Kong, South Korea, Taiwan) and 8 judges, each with a country
//   round1_last_match  Round 1 drawn and scored except its last match, to show the Round 2 draw live
//   round2_done        both preliminary rounds scored, waiting for "Lock the top 8" to start the knockout
// Running it again starts over. The database refuses a real (non-test) event, so this can never wipe one,
// whatever the screen does; the screen only offers it on a test event as a courtesy.
import { getSupabase } from '../../core/supabaseClient.js';
import { describeError } from '../../core/errors.js';

// These mirror the database function, which derives the same numbers from its own arrays
// (supabase/migrations/20261207100000_btc_load_demo_field.sql): change one side, change the other. This side
// only feeds the card's wording; the counts shown after a load come from the server's own reply, so they
// cannot be wrong.
export const DEMO_TEAM_COUNT = 20;
export const DEMO_JUDGE_COUNT = 8;
// Two preliminary rounds of 10 matches each.
export const DEMO_ROUND_MATCH_COUNT = DEMO_TEAM_COUNT / 2;

export const DEMO_STAGES = Object.freeze({
  roster: 'roster',
  round1: 'round1_last_match',
  round2: 'round2_done',
});

// The load writes a few hundred rows in one transaction, so it gets longer than the 10 s a plain
// read does; past this the screen stops waiting (the request is not cancelled) and says so.
export const DEMO_LOAD_TIMEOUT_MS = 20000;
export const DEMO_TIMEOUT_MESSAGE =
  'This is taking longer than expected. The demo may or may not have loaded. Reload the page to check.';
export const DEMO_REFRESH_FAILED_MESSAGE =
  'The demo loaded, but this page could not refresh. Retry to see it.';

// stage: one of DEMO_STAGES' values. Resolves to the counts the database loaded:
// { teams, judges, matches, confirmed }.
export async function loadDemo(orgId, eventId, stage, client = getSupabase()) {
  const { data, error } = await client.rpc('load_btc_demo_field', {
    p_org_id: orgId,
    p_event_id: eventId,
    p_stage: stage,
  });
  if (error) throw error;
  return data;
}

// Keyed on the hint the database attaches to each refusal, never on message wording. Anything
// unrecognised falls through to describeError (a raw failure becomes the generic "try again").
const REFUSALS = {
  demo_not_test: 'Demo data loads only into a test event. Open a test event and try again.',
  demo_not_btc: 'Demo data is for BTC events only. Open a BTC event and try again.',
  demo_event_not_found: 'We could not find this event. Reload the page.',
  demo_stage_invalid: 'That demo is not available. Reload the page and try again.',
};

export function describeDemoError(err) {
  return REFUSALS[err?.hint] ?? describeError(err);
}

// What the screen tells the person once the load worked.
export function describeDemoLoaded({ teams, judges, matches, confirmed }) {
  if (!matches) return `Demo roster loaded: ${teams} teams and ${judges} judges, no matches.`;
  if (confirmed < matches) {
    return `Demo loaded: ${teams} teams and ${judges} judges. Round 1 has one match left to score; confirm it, then draw Round 2.`;
  }
  return `Demo loaded: ${teams} teams and ${judges} judges, both preliminary rounds scored. Lock the top 8 in Standings when you are ready.`;
}
