// How a guest says what they thought of one sample. The host picks one scale per session.
//   reaction: 'like' | 'neutral' | 'dislike'  (the default for relaxed public nights, the lowest effort for a guest)
//   ten:      a whole number 1 to 10
export const SCALES = Object.freeze({
  reaction: Object.freeze({
    id: 'reaction',
    label: 'Like / Neutral / Not for me',
    options: Object.freeze([
      { value: 'like', label: 'Like it' },
      { value: 'neutral', label: 'Neutral' },
      { value: 'dislike', label: 'Not for me' },
    ]),
  }),
  ten: Object.freeze({ id: 'ten', label: '1 to 10', options: null }),
});

export function isValidScore(scaleId, value) {
  if (scaleId === 'reaction') return value === 'like' || value === 'neutral' || value === 'dislike';
  if (scaleId === 'ten') return Number.isInteger(value) && value >= 1 && value <= 10;
  return false;
}

// Points used to rank: reaction like 2, neutral 1, dislike 0 (a reaction is a three step scale); ten as given.
export function pointsOf(scaleId, value) {
  if (scaleId === 'reaction') return { like: 2, neutral: 1, dislike: 0 }[value];
  return value;
}
