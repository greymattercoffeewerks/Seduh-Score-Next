import { it, expect } from 'vitest';
import { allowedRedirect } from './screen.js';

const origin = 'https://www.seduhscore.com';
it('allows our own Billing pages and Pocket Pay hosted pages only', () => {
  expect(allowedRedirect(origin + '/app/#/billing?order=1', origin)).toBe(true);
  expect(allowedRedirect(origin + '/app/#/billing-test?order=1', origin)).toBe(true);
  expect(allowedRedirect('https://pocket-pay-test.threeg.asia/?tx_id=1', origin)).toBe(true);
  expect(allowedRedirect('https://pocket-pay.threeg.asia/?tx_id=1', origin)).toBe(true);
  expect(allowedRedirect('https://payv2.threeg.asia/?tx_id=1', origin)).toBe(true);
  expect(allowedRedirect('https://payv2.threeg.asia.evil.test/', origin)).toBe(false);
});
it('refuses look-alike hosts, other origins and non-strings', () => {
  expect(allowedRedirect('https://pocket-pay-test.threeg.asia.evil.test/', origin)).toBe(false);
  expect(allowedRedirect('https://evil.test/https://pocket-pay.threeg.asia/', origin)).toBe(false);
  expect(allowedRedirect('https://evil.test/app/#/billing', origin)).toBe(false);
  expect(allowedRedirect(undefined, origin)).toBe(false);
});
