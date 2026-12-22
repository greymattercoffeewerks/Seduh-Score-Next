import { expect, it } from 'vitest';
import * as words from './words.js';
it('uses the exact disclosure and consent wording', () => {
  expect(words.LABEL_ORGANISER_REPORTED).toBe('Organiser-reported');
  expect(words.LABEL_VERIFIED).toBe('Verified');
  expect(words.CONSENT_SENTENCE).toBe(
    "I have the competitors' agreement to publish their names and results.",
  );
});
it('covers every review state and hint with distinct safe words', () => {
  expect(['submitted', 'approved', 'rejected', 'withdrawn'].map(words.statusWords)).toEqual([
    'Submitted for review',
    'Approved',
    'Rejected',
    'Withdrawn',
  ]);
  const hints = [
    'consent_required',
    'placings_invalid',
    'placings_too_many',
    'name_required',
    '42501',
  ];
  const messages = hints.map(words.submitErrorWords);
  expect(new Set(messages).size).toBe(5);
  for (const msg of messages) expect(msg).toMatch(/^[A-Z][^_]+[.]$/);
  expect(words.submitErrorWords('private')).toBe(messages[4]);
  expect(words.submitErrorWords('constructor')).toBe(messages[4]);
});
it('keeps forbidden vocabulary out of all copy and source comments', () => {
  const sources = import.meta.glob('./*.{js,css,html,md}', {
    query: '?raw',
    import: 'default',
    eager: true,
  });
  expect(Object.keys(sources)).toContain('./words.js');
  for (const source of Object.values(sources))
    expect(source.toLowerCase()).not.toContain('tri' + 'o');
});
it('explains invalid details, locked submissions, wrong format and test data', () => {
  expect(
    ['event_invalid', 'submission_locked', 'not_results_only', 'test_event'].map((hint) =>
      words.submitErrorWords(hint),
    ),
  ).toEqual([
    'Check the event name, date and other details.',
    'This submission can no longer be edited. Check its current status.',
    'This event does not accept externally reported results.',
    'Test events cannot publish results.',
  ]);
});
