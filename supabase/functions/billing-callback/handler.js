import { rpc, apply } from '../_shared/payment/http.js';
// Native constant-time comparison of fixed-length digests.
import { timingSafeEqual, createHash } from 'node:crypto';
export function matches(received, stored) {
  const digest = (value) =>
    createHash('sha256')
      .update(value || '')
      .digest();
  return timingSafeEqual(digest(received), digest(stored)) && Boolean(stored);
}
export async function handleRequest(req, { service, billing, adapter }) {
  if (req.method !== 'GET') return new Response(null, { status: 405 });
  let location = billing;
  try {
    const { successIndicator, providerRef } = adapter.parseReturn(new URL(req.url).searchParams);
    const [row] = providerRef ? await rpc(service, 'billing_pending', { p_ref: providerRef }) : [];
    const valid = matches(successIndicator, row?.indicator);
    // Never forward untrusted query values to a provider.
    const status = await adapter.fetchStatus(row?.ref ?? 'unknown');
    if (valid && row) {
      if (['paid', 'failed', 'cancelled'].includes(status.status))
        await apply(service, row.id, status);
      location += '?order=' + row.id;
    }
  } catch {
    /* Reconciliation retries provider and database failures. */
  }
  return new Response(null, {
    status: 302,
    headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
