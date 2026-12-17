import { expect, it } from 'vitest';
import { current, price } from './plans.js';
it('requires an active grant even after checkout', () => {
  const g = { valid_from: '2026-01-01', valid_until: '2027-01-01' };
  expect(
    current(
      [g, { ...g, revoked_at: '2026-01-02' }, { valid_from: '2027-01-01' }],
      Date.parse('2026-10-01'),
    ),
  ).toEqual([g]);
  expect(current([g], Date.parse(g.valid_until))).toEqual([]);
});
it('uses the pricing estimate only when available', () => {
  expect(price({ amount_minor: 2500 }, 0.78)).toBe('BND 25.00 · about USD 20 (estimate)');
  expect(price({ amount_minor: 2500 })).toBe('BND 25.00');
});
