import { expect, it, vi } from 'vitest';
import { submitResultsOnly } from './entryClient.js';
import { submitErrorWords } from './words.js';

it('sends consent and only the submitted fields, mapping the returned event id', async () => {
  const rpc = vi.fn().mockResolvedValue({
    data: { event_id: 'new', status: 'submitted', published: false, extra: 1 },
  });
  const event = { name: 'Cup' },
    rows = [{ place: 1, name: 'Jo' }];
  expect(await submitResultsOnly({ rpc }, 'org', null, event, rows, true)).toEqual({
    eventId: 'new',
    status: 'submitted',
    published: false,
  });
  expect(rpc).toHaveBeenCalledWith('submit_results_only', {
    p_org_id: 'org',
    p_event_id: null,
    p_event: event,
    p_placings: rows,
    p_consent: true,
  });
});
it.each([
  'consent_required',
  'placings_invalid',
  'placings_too_many',
  'name_required',
  'event_invalid',
  'submission_locked',
  'not_results_only',
  'test_event',
  'unknown',
])('maps %s without exposing database messages', async (hint) => {
  const rpc = async () => ({ error: { hint, message: 'private' } });
  const message = submitErrorWords(hint);
  expect(message === submitErrorWords()).toBe(hint === 'unknown');
  await expect(submitResultsOnly({ rpc })).rejects.toThrow(message);
});
it('hides even a recognised hint on a membership denial', async () => {
  const rpc = async () => ({ error: { code: '42501', hint: 'test_event', message: 'private' } });
  await expect(submitResultsOnly({ rpc })).rejects.toMatchObject({
    message: 'Organisation not found.',
    hint: undefined,
  });
});
