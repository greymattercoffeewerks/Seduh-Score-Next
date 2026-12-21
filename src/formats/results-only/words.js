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
  consent_required: 'Confirm that the competitors agreed to publication.',
  placings_invalid: 'Check the placings and try again.',
  placings_too_many: 'Submit no more than 64 placings.',
  name_required: 'Enter the missing name before submitting.',
};
export function submitErrorWords(hint) {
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
  csv_columns: 'Check the column names and the number of fields.',
};
