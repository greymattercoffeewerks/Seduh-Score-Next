// @vitest-environment node
import { it, expect } from 'vitest';
import { billingEmail } from './emails.js';

const paid = {
  test: false,
  kind: 'paid',
  amount: 2500,
  number: 17,
  sku: 'annual',
  receipt: {
    seller: 'Grey Matter Coffee Werks',
    registration: 'RC 123',
    organisation: 'Org <b>x</b>',
    name: 'A & B',
    from: '2027-01-14T16:00:00Z',
    until: '2028-01-14T16:00:00Z',
  },
};
it('builds a branded receipt with the number, seller, plan, dates and BND amount in html and text', () => {
  const e = billingEmail(paid, 'https://example.test/app/#/billing');
  expect(e.subject).toBe('Receipt 17: payment received');
  for (const part of [e.html, e.text]) {
    expect(part).toContain('Grey Matter Coffee Werks');
    expect(part).toContain('BND 25.00');
    expect(part).toContain('RC 123');
  }
  expect(e.html).toContain('prefers-color-scheme: dark');
  expect(e.html).toContain('15 Jan 2027 to 14 Jan 2028');
  expect(e.text).not.toMatch(/USD|undefined|TEST/);
});
it('escapes organisation and billing names in the html', () => {
  const e = billingEmail(paid, 'https://example.test/');
  expect(e.html).not.toContain('<b>x</b>');
  expect(e.html).toContain('Org &lt;b&gt;x&lt;/b&gt;');
  expect(e.html).toContain('A &amp; B');
});
it('marks test receipts unmistakably and omits an unset registration line', () => {
  const m = { ...paid, test: true, receipt: { ...paid.receipt, registration: undefined } };
  const e = billingEmail(m, 'https://example.test/');
  expect(e.subject.startsWith('TEST · ')).toBe(true);
  expect(e.text).toContain('No real money was taken');
  expect(e.html).toContain('No real money was taken');
  expect(e.text).not.toContain('Registration');
});
it('tolerates unreadable dates and builds the failed and renewal emails', () => {
  const e = billingEmail(
    { ...paid, receipt: { ...paid.receipt, from: 'soon', until: 'later' } },
    'x',
  );
  expect(e.text).toContain('soon to later');
  const f = billingEmail({ kind: 'failed' }, 'https://example.test/b');
  expect(f.text).toContain('https://example.test/b');
  expect(f.text).toContain('not completed');
  const r = billingEmail({ kind: 'renew-14', receipt: {} }, 'https://example.test/b');
  expect(r.subject).toBe('Annual renewal reminder');
  expect(r.text).toContain('14 days');
  expect(r.text).toContain('never charge automatically');
});

it('shows the date paid and the event name, and leaves the rows out when they are unknown', () => {
  const full = billingEmail(
    { ...paid, sku: 'per_event', paidAt: '2027-01-14T17:00:00Z', event: 'Spring <i>Cupping</i>' },
    'https://example.test/app/#/billing',
  );
  expect(full.html).toContain('Date paid');
  expect(full.html).toContain('15 Jan 2027');
  expect(full.html).toContain('Spring &lt;i&gt;Cupping&lt;/i&gt;');
  expect(full.text).toContain('Spring <i>Cupping</i>');
  const bare = billingEmail(paid, 'https://example.test/app/#/billing');
  expect(bare.html).not.toContain('Date paid');
  expect(bare.html).not.toMatch(/>Event</);
});

it('puts the site mark and the plain name "Seduh Score" in the header of every email, with no dot between the words', () => {
  const e = billingEmail(paid, 'https://example.test/app/#/billing');
  expect(e.html).toContain('https://www.seduhscore.com/email/seduh-mark.png');
  expect(e.html).toContain('>Seduh Score<');
  expect(e.html).not.toMatch(/SEDUH|<span[^>]*>&middot;<\/span>/);
});

it('shows the finished receipt number, and does not repeat TEST when the number already says it', () => {
  const live = billingEmail({ ...paid, number: '0001-27BN' }, 'https://example.test/app/#/billing');
  expect(live.subject).toBe('Receipt 0001-27BN: payment received');
  expect(live.html).toContain('0001-27BN');
  const test = billingEmail(
    { ...paid, test: true, number: 'TEST-0001-27BN' },
    'https://example.test/app/#/billing',
  );
  expect(test.subject).toBe('Receipt TEST-0001-27BN: payment received');
  expect(test.html).toContain('TEST PAYMENT');
  const old = billingEmail(
    { ...paid, test: true, number: 3 },
    'https://example.test/app/#/billing',
  );
  expect(old.subject).toBe('TEST · Receipt 3: payment received');
});
