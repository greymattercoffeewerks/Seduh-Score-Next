// Liga Seduh's wording: the one place its refusals are written. A refusal is chosen by the database's stable hint, never by
// its text, so a rewording on the server cannot change what an organiser reads.
import { describeError } from '../../core/errors.js';

const REFUSALS = {
  // votes, judge, confirm
  liga_votes_too_many: 'That is more votes than this match takes. Take one back first.',
  liga_votes_invalid: 'A cup can get from 0 to 5 votes.',
  liga_cup_invalid: 'That vote is for someone who is not in this vote.',
  liga_revote_not_needed: 'There is nothing to revote yet.',
  liga_judge_not_needed: 'This match needs no tiebreaker judge.',
  liga_judge_pick_invalid: 'The judge must pick one of the brewers in this match.',
  liga_match_not_voted: 'That match takes no votes.',
  liga_match_decided: 'That match has already been confirmed. Undo its result first.',
  liga_result_changed: 'The result changed on another device. Look again before confirming.',
  // one brewer absent from one match
  liga_absent_not_allowed: 'Only a regular group of three can have one brewer absent.',
  liga_absent_taken: 'Another brewer is already marked as not coming to this match.',
  liga_votes_recorded: 'Votes are already in for this match. Take them back first.',
  liga_seat_invalid: 'That brewer is not in this match.',
  // setup, draw, late arrival, withdrawal
  final_started: 'The Final has started, so this can no longer be changed. Undo the Final first.',
  liga_setup_locked: 'Setup is locked because scoring has started. Rounds can only be reduced.',
  liga_round_played: 'A round that has been played cannot be dropped.',
  liga_rounds_invalid: 'Rounds must be between 1 and 15.',
  liga_too_few_brewers: 'Add at least 2 brewers first.',
  liga_too_many_rounds: 'That is too many rounds for this many brewers.',
  liga_rounds_mismatch: 'The draw does not match the rounds set up. Try again.',
  liga_draw_shape: 'That draw is not valid. Try again.',
  liga_draw_repeat_pair: 'That draw has two brewers meeting again. Try again.',
  liga_draw_repeat_brewer: 'That draw has a brewer twice in a round. Try again.',
  liga_draw_missing_brewer: 'That draw leaves a brewer without a match. Try again.',
  liga_draw_sizes: 'That draw does not fit the number of brewers. Try again.',
  liga_draw_unknown_brewer: 'That draw names someone who is not a brewer here.',
  liga_seed_invalid: 'The draw did not record its seed. Try again.',
  liga_use_redraw: 'Nothing is scored yet, so redraw the rounds instead.',
  liga_mid_round: 'A round is under way. Wait until it is finished.',
  liga_no_rounds_left: 'No rounds are left for a late brewer to join.',
  liga_brewer_exists: 'That brewer is already in the league.',
  liga_brewer_not_found: 'That brewer is not part of this event.',
  liga_already_withdrawn: 'That brewer has already left.',
  // devices (paid tiers)
  liga_devices_off: 'This event does not track devices.',
  liga_devices_invalid: 'List at least one device, with plain names.',
  liga_device_invalid: 'That device is not on this event.',
  liga_brought_invalid: 'Keep each note to 40 characters or fewer.',
  // Final
  liga_judges_invalid: 'Name both Final judges.',
  liga_final_judges_missing: 'Name the two Final judges first.',
  liga_rounds_incomplete: 'Every match must be confirmed before the Final.',
  liga_final_exists: 'The Final has already started.',
  liga_final_field_short: 'Fewer than two brewers are left for a Final.',
  liga_final_field_mismatch: 'The Final field does not match the table. Look again.',
  liga_nothing_to_settle: 'There is no tie to settle.',
  liga_settlement_invalid:
    'Brewers are level at the cut. Choose who goes through and say how it was settled.',
  entitlement_required: 'This is not part of the current plan.',
  event_window_locked: 'This event is closed.',
};

export const METHOD_WORDS = {
  rock_paper_scissors: 'Rock, paper, scissors',
  coin_toss: 'Coin toss',
  play_off: 'Play-off',
  organiser_call: 'Organiser’s call',
  other: 'Other',
};

// What the room reads under a match: how it ended, in words (colour is never the only carrier).
export function matchKindWords(match) {
  if (match.kind === 'rest') return 'Rests this round';
  if (match.kind === 'walkover')
    return match.decided ? `Walkover: ${match.absent} did not come` : 'Walkover';
  if (!match.decided) return 'Being decided';
  return match.absent ? `${match.absent} did not come: 0 points` : 'Decided';
}

export function placeWord(place) {
  return ['1st', '2nd', '3rd'][place - 1] ?? `${place}th`;
}

export function describeLigaError(err) {
  return REFUSALS[err?.hint] ?? describeError(err);
}
