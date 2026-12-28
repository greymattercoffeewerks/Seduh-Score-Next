import { it, expect } from 'vitest';
import { allowedRedirect, receipt } from './screen.js';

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

// The Billing screen builds its receipt with el(), which only appends nodes: a bare string child throws and takes the
// whole screen down ("Billing is unavailable") once an organisation has a paid order.
const paidOrder = (over = {}) => ({
  sku: 'per_event',
  status: 'paid',
  amount_minor: 2500,
  currency: 'BND',
  is_test: true,
  receipt_no: 1,
  paid_at: '2027-01-14T17:00:00Z',
  receipt: {
    seller: 'Grey Matter Coffee Werks',
    organisation: 'Org',
    name: 'A Buyer',
    from: '2027-01-14T17:00:00Z',
    until: '2027-01-21T17:00:00Z',
  },
  ...over,
});
it('renders a paid test order receipt with the TEST notice, amount, event and rows', () => {
  const node = receipt(paidOrder(), 'Spring Cupping');
  const box = node.querySelector('.billing-receipt');
  expect(box.querySelector('.billing-receipt-test').textContent).toContain('TEST PAYMENT');
  expect(box.querySelector('.billing-receipt-test').textContent).toContain(
    'No real money was taken',
  );
  expect(box.querySelector('h2').textContent).toBe('TEST · Receipt 1');
  expect(box.querySelector('.billing-receipt-amount').textContent).toContain('25.00');
  expect(box.querySelector('.billing-receipt-rows').textContent).toContain('Spring Cupping');
  expect(box.querySelector('.billing-receipt-rows').textContent).toContain(
    'Grey Matter Coffee Werks',
  );
  expect(node.querySelector('summary').textContent).toBe('Receipt 1');
});
it('renders a live receipt without the TEST notice and without an event or registration row', () => {
  const node = receipt(paidOrder({ is_test: false, sku: 'annual' }), undefined);
  const box = node.querySelector('.billing-receipt');
  expect(box.querySelector('.billing-receipt-test')).toBeNull();
  expect(box.querySelector('h2').textContent).toBe('Receipt 1');
  expect(box.querySelector('.billing-receipt-rows').textContent).not.toContain('Event');
  expect(box.querySelector('.billing-receipt-rows').textContent).not.toContain('Registration');
});

it('shows the finished receipt number, falls back to the plain number, and does not repeat TEST', () => {
  const live = receipt(paidOrder({ is_test: false, receipt_ref: '0001-27BN' }), undefined);
  expect(live.querySelector('h2').textContent).toBe('Receipt 0001-27BN');
  expect(live.querySelector('summary').textContent).toBe('Receipt 0001-27BN');
  expect(live.querySelector('.billing-receipt-rows').textContent).toContain('0001-27BN');
  const test = receipt(paidOrder({ receipt_ref: 'TEST-0001-27BN' }), undefined);
  expect(test.querySelector('h2').textContent).toBe('Receipt TEST-0001-27BN');
  const old = receipt(paidOrder({ receipt_ref: null }), undefined);
  expect(old.querySelector('h2').textContent).toBe('TEST · Receipt 1');
});
