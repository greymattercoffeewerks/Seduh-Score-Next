import { expect, it } from 'vitest';
import { buildResultsOnlyPayload, isOrganiserReported } from './payload.js';
it('projects only the public keys, including on each placing and consent', () => {
  const extra = { email: 'private', phone: 'private', org_name: 'private', secret: 'private' };
  const event = {
    ...extra,
    name: ' Open\u202e ',
    event_date: '2027-01-16',
    competition_name: 'Blending',
    city: 'Kuala Belait',
    venue: 'Hall',
  };
  const row = { place: 1, name: 'Lee', country: 'BN', team: 'Club' };
  const now = '2027-01-16T08:30:00Z';
  const payload = buildResultsOnlyPayload({ event, placings: [{ ...row, ...extra }], now });
  expect(payload).toStrictEqual({
    format: 'results_only',
    source: 'organiser_reported',
    competition_name: 'Blending',
    event_name: 'Open',
    event_date: '2027-01-16',
    venue: 'Hall',
    city: 'Kuala Belait',
    placings: [row],
    consent: { by_role: 'organiser', at: now },
  });
  expect(isOrganiserReported(payload)).toBe(true);
  expect(isOrganiserReported({ format: 'results_only' })).toBe(false);
  expect(isOrganiserReported(null)).toBe(false);
});
