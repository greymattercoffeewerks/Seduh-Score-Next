import { createHash, timingSafeEqual } from 'node:crypto';
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'no-store',
};
// The scheduled job proves itself with its own secret in the x-billing-cron header (the gateway JWT check is off).
// A missing or empty secret refuses everything, and the value is never logged.
// It is not compared with the injected service key: that value is not guaranteed to match the key the job holds.
export function isScheduled(req, secret) {
  if (typeof secret !== 'string' || secret.length === 0) return false;
  const sent = req.headers.get('x-billing-cron') || '';
  if (sent.length === 0) return false;
  const digest = (v) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(sent), digest(secret));
}
export async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}
function safeHint(error) {
  return [
    'event_already_covered',
    'event_invalid',
    'checkout_pending',
    'country_required',
    'bad_country',
    'code_unavailable',
    'void_window_closed',
    'override_required',
    'admin_required',
    'admin_mfa_required',
    'admin_session_ended',
  ].includes(error?.hint)
    ? error.hint
    : 'billing_unavailable';
}

// Arbitrary provider errors, database details and JSON parse errors can echo
// payloads. Log only known diagnostic strings and a fixed operation fallback.
export function logBillingError(error, fallback) {
  const code =
    typeof error?.code === 'string' && /^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(error.code)
      ? error.code
      : 'billing_error';
  const hint = safeHint(error);
  const message = [
    'Invalid refund',
    'Refund unavailable',
    'Refund exceeds balance',
    'Override reason required',
    'Cannot cancel',
    'Billing name required',
    'Choose a dated test event',
    'Already covered',
    'Checkout pending',
    'Unavailable',
    'Invalid billing transition',
    'Unknown status',
    'invalid_amount',
    'void_window_closed',
    'Missing mail configuration',
    'Mail delivery failed',
  ].includes(error?.message)
    ? error.message
    : fallback;
  console.error(code, hint, message);
}
export function post(action) {
  return async (req, d) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers });
    try {
      return Response.json(await action(req, d), { headers });
    } catch (e) {
      const hint = safeHint(e);
      logBillingError(e, 'Billing request failed');
      return Response.json({ hint }, { status: 400, headers });
    }
  };
}
export function apply(service, id, { status, amountMinor, currency }) {
  return rpc(service, 'billing_apply_event', {
    p_id: id,
    p_kind: status,
    p_minor: amountMinor ?? null,
    p_currency: currency ?? null,
  });
}
