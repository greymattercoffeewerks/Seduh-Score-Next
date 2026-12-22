// Liga Seduh's wording: the one place its refusals are written. A refusal is chosen by the database's stable hint, never by
// its text, so a rewording on the server cannot change what an organiser reads.
import { describeError } from '../../core/errors.js';

const REFUSALS = {
  liga_votes_incomplete: 'Not every vote is in yet. Confirm once the total is reached.',
  liga_votes_too_many: 'That is more votes than this match takes. Take one back first.',
  liga_match_decided: 'That match has already been confirmed.',
  liga_result_changed: 'The result changed on another device. Look again before confirming.',
  liga_final_started:
    'The Final has started, so earlier matches can no longer be changed. Undo the Final first.',
  liga_setup_locked: 'Setup is locked because the first match has started.',
  liga_draw_invalid: 'That draw is not valid (someone would meet twice). Try again.',
  liga_not_enough_brewers: 'Add at least 2 brewers first.',
  liga_cap_reached: 'This plan allows up to 8 brewers. More needs a paid plan.',
  liga_tie_unsettled:
    'Brewers are level at the cut. Choose who goes through and how it was settled.',
  liga_withdrawn_in_final: 'A brewer who withdrew cannot be in the Final.',
};

export function describeLigaError(err) {
  return REFUSALS[err?.hint] ?? describeError(err);
}
