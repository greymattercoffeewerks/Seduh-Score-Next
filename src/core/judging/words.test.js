import { it, expect } from 'vitest';
import { judgeWord, passWord, deviceWord } from './words.js';
it('names pass and device states without printing arbitrary input', () => {
  expect(['issued', 'claimed', 'revoked', 'expired'].map(passWord)).toEqual([
    'Issued',
    'Claimed',
    'Revoked',
    'Expired',
  ]);
  expect(deviceWord('pending')).toBe('Awaiting approval');
  expect(passWord('secret')).toBe('Unavailable');
});
it('describes only the current sheet even with other seats supplied', () => {
  expect(
    ['none', 'draft', 'submitted'].map((state) => judgeWord(state, { submittedSeats: [1, 2] })),
  ).toEqual(['Not started', 'Draft', 'Submitted']);
});
