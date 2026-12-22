import { submitErrorWords } from './words.js';

export async function submitResultsOnly(client, orgId, eventId, event, placings, consent) {
  const { data, error } = await client.rpc('submit_results_only', {
    p_org_id: orgId,
    p_event_id: eventId,
    p_event: event,
    p_placings: placings,
    p_consent: consent,
  });
  if (error) {
    const denied = error.code === '42501';
    const hint = denied ? undefined : error.hint;
    throw Object.assign(new Error(submitErrorWords(hint, error.code)), { hint, code: error.code });
  }
  return { eventId: data.event_id, status: data.status, published: data.published };
}
