const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Cache-Control': 'no-store',
};
export async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data;
}
export function post(action) {
  return async (req, d) => {
    if (req.method === 'OPTIONS') return new Response(null, { headers });
    if (req.method !== 'POST') return new Response(null, { status: 405, headers });
    try {
      return Response.json(await action(req, d), { headers });
    } catch (e) {
      const hint = [
        'event_already_covered',
        'event_invalid',
        'checkout_pending',
        'code_unavailable',
        'void_window_closed',
        'override_required',
        'admin_required',
        'admin_mfa_required',
        'admin_session_ended',
      ].includes(e?.hint)
        ? e.hint
        : 'billing_unavailable';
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
