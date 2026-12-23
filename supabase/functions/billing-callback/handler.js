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
// Pocket's docs say GET, but its server sends a POST (seen in the sandbox, 22 Dec). The body format is not
// documented, so accept a form body, a JSON body or the query. The values are never trusted: the indicator must
// match and only Pocket's own status answer can grant, so a forged or malformed request changes nothing.
export const MAX_BODY_BYTES = 4096;
const FIELDS = { orderid: 'OrderId', successindicator: 'successIndicator', message: 'Message' };

async function readCapped(req, max) {
  if (!req.body) return '';
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return null;
  const reader = req.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

function fromText(text, contentType) {
  const pairs = [];
  const json = /json/i.test(contentType) || /^\s*[[{]/.test(text);
  if (json) {
    const body = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return pairs;
    for (const [k, v] of Object.entries(body))
      if (['string', 'number'].includes(typeof v)) pairs.push([k, String(v)]);
  } else {
    for (const [k, v] of new URLSearchParams(text)) pairs.push([k, v]);
  }
  return pairs;
}

// Only the three known fields survive, with the names the adapter reads, each capped in length.
function normalise(pairs) {
  const out = new URLSearchParams();
  for (const [k, v] of pairs) {
    const name = FIELDS[k.toLowerCase()];
    if (name && !out.has(name)) out.set(name, v.slice(0, 200));
  }
  return out;
}

export async function handleRequest(req, { service, billing, adapter }) {
  if (req.method !== 'GET' && req.method !== 'POST') return new Response(null, { status: 405 });
  const post = req.method === 'POST';
  try {
    const pairs = [...new URL(req.url).searchParams];
    if (post) {
      const text = await readCapped(req, MAX_BODY_BYTES);
      if (text === null) return new Response(null, { status: 413 });
      try {
        pairs.unshift(...fromText(text, req.headers.get('content-type') || ''));
      } catch {
        /* A malformed body is the same as no body: nothing is granted. */
      }
    }
    const { successIndicator, providerRef } = adapter.parseReturn(normalise(pairs));
    const [row] = providerRef ? await rpc(service, 'billing_pending', { p_ref: providerRef }) : [];
    if (row) {
      const valid = matches(successIndicator, row.indicator);
      // Never forward untrusted request values to a provider.
      const status = await adapter.fetchStatus(row.ref);
      if (valid && ['paid', 'failed', 'cancelled'].includes(status.status))
        await apply(service, row.id, status);
    }
  } catch {
    /* Reconciliation retries provider and database failures. */
  }
  // A server call gets a plain 200 (it follows no redirect and learns nothing); a browser is sent back to billing.
  if (post) return new Response('OK', { status: 200, headers: { 'Cache-Control': 'no-store' } });
  return new Response(null, {
    status: 302,
    headers: { Location: billing, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
