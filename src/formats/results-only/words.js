export const LABEL_ORGANISER_REPORTED = 'Organiser-reported';
export const LABEL_VERIFIED = 'Verified';
export const CONSENT_SENTENCE =
  "I have the competitors' agreement to publish their names and results.";

const statuses = {
  submitted: 'Submitted for review',
  approved: 'Approved',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
};
export function statusWords(status) {
  return Object.hasOwn(statuses, status) ? statuses[status] : 'Status unavailable';
}

const errors = {
  event_invalid: 'Check the event name, date and other details.',
  submission_locked: 'This submission can no longer be edited. Check its current status.',
  not_results_only: 'This event does not accept externally reported results.',
  test_event: 'Test events cannot publish results.',
  consent_required: 'Confirm that the competitors agreed to publication.',
  placings_invalid: 'Check the placings and try again.',
  placings_too_many: 'Submit no more than 64 placings.',
  name_required: 'Enter the missing name before submitting.',
  // the open page (results-submit)
  code_invalid: 'Check the code, or ask for a new one.',
  rate_limited: 'Too many attempts. Please wait 10 minutes and try again.',
  turnstile_failed: 'Complete the verification again.',
  too_many_pending: 'You already have three submissions waiting for review.',
  already_submitted: 'You already sent these results and they are waiting for review.',
  sender_invalid: 'Check your name, the organising group and the link.',
  email_failed: 'We could not send the code. Check the address and try again.',
};
export function submitErrorWords(hint, code) {
  if (code === '42501') return 'Organisation not found.';
  return Object.hasOwn(errors, hint)
    ? errors[hint]
    : 'We could not submit these results. Please try again.';
}

export const problemWords = {
  place_invalid: 'Enter a whole number from 1 to 999.',
  name_required: 'Enter a competitor name.',
  name_too_long: 'Use up to 120 characters for the name.',
  team_too_long: 'Use up to 120 characters for the team.',
  country_invalid: 'Enter a two-letter country code such as BN.',
  too_few: 'Add at least one placing.',
  too_many: 'Use up to 64 placings.',
  csv_quotes: 'Check the quotation marks.',
  example_row: 'This is an example row from the sample. Replace it or delete it.',
  csv_columns: 'Check the column names and the number of fields.',
};
