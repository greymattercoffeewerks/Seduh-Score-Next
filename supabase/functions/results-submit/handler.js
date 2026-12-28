// results-submit: the open "send your results" page and the owner's decision.
//   POST { action: 'code',   email, token }                       -> emails a 6-digit code
//   POST { action: 'submit', email, code, token, sender_name, organiser_name, proof_url?, consent, event, placings }
//   POST { action: 'approve' | 'reject', id, ... }               -> the owner only (the caller's JWT), emails the decision
// The public actions pass a Cloudflare Turnstile check, then per-address, per-email rate limits (public.signup_allow, shared with
// organiser sign-up). Nothing is stored until the code is entered. Every value is validated again in the database.
import { FROM, RESEND_URL } from '../_shared/registrationEmail.js';
import { codeEmail, receivedEmail, approvedEmail, declinedEmail } from './emails.js';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (data, status = 200) => Response.json(data, { headers, status });
const fail = (hint, status = 400) => reply({ hint }, status);
const encoder = new TextEncoder();
const MAX_BODY = 30000;
const RESULTS_URL = 'https://www.seduhscore.com/results/';
// the sender's links page: the per-result secret rides in the URL fragment, which a browser never sends to any server
const LINKS_URL = 'https://www.seduhscore.com/results-claims/#';

async function fingerprint(secret, value) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');
}
const validEmail = (email) =>
  typeof email === 'string' &&
  email.length <= 254 &&
  /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email);
const isText = (v, max) => typeof v === 'string' && v.length <= max;

// Shape only: the database validates every value. This keeps unknown keys and oversized input out of the call.
export function validForm(f) {
  return (
    validEmail(f.email) &&
    f.consent === true &&
    isText(f.sender_name, 80) &&
    isText(f.organiser_name, 120) &&
    (f.proof_url == null || isText(f.proof_url, 300)) &&
    f.event !== null &&
    typeof f.event === 'object' &&
    !Array.isArray(f.event) &&
    Array.isArray(f.placings) &&
    f.placings.length >= 1 &&
    f.placings.length <= 64
  );
}
const EVENT_KEYS = ['name', 'event_date', 'venue', 'city', 'competition_name'];
const PLACING_KEYS = ['place', 'name', 'team', 'country'];
const pick = (object, keys) =>
  Object.fromEntries(keys.filter((k) => object?.[k] !== undefined).map((k) => [k, object[k]]));

async function mail(deps, to, { subject, text, html }) {
  try {
    const res = await deps.fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + deps.resend, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], subject, text, html }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function handleRequest(req, d) {
  if (req.method === 'OPTIONS') return new Response(null, { headers, status: 204 });
  if (req.method !== 'POST') return fail('bad_request', 405);
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return fail('bad_request');
    const f = JSON.parse(raw);
    if (f === null || typeof f !== 'object') return fail('bad_request');
    if (['approve', 'reject'].includes(f.action)) return await decide(d, f);
    if (!d.turnstileSecret || !d.resend) return fail('server_error', 500);
    if (!validEmail(f.email) || !['code', 'submit'].includes(f.action)) return fail('bad_request');
    const allow = async (bucket, limit) => {
      const { data, error } = await d.service.rpc('signup_allow', {
        p_bucket: await fingerprint(d.turnstileSecret, bucket),
        p_limit: limit,
      });
      return !error && data === true;
    };
    // The gateway-appended address, never a caller-supplied first hop.
    const ip = req.headers.get('x-forwarded-for')?.split(',').at(-1).trim() || 'unknown';
    const email = f.email.toLowerCase();
    if (!(await allow('results:' + f.action + ':ip:' + ip, 30))) return fail('rate_limited', 429);
    if (typeof f.token !== 'string' || !f.token || f.token.length > 2048)
      return fail('turnstile_failed');
    const check = await d.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: d.turnstileSecret, response: f.token }),
    });
    if (!check.ok || (await check.json()).success !== true) return fail('turnstile_failed');
    if (!(await allow('results:' + f.action + ':email:' + email, f.action === 'code' ? 3 : 6)))
      return fail('rate_limited', 429);
    const digest = (code) => fingerprint(d.turnstileSecret, 'rcode:' + email + ':' + code);
    if (f.action === 'code') {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
      // keyed 'results:' so a code for organiser sign-up never opens this door, and the reverse
      const { error } = await d.service.rpc('signup_code', {
        p_email: 'results:' + email,
        p_digest: await digest(code),
      });
      if (error || !(await mail(d, email, codeEmail(code)))) return fail('email_failed', 502);
      return reply({ ok: true });
    }
    if (!validForm(f) || typeof f.code !== 'string' || !/^\d{6}$/.test(f.code))
      return fail('bad_request');
    const form = {
      email,
      consent: true,
      sender_name: f.sender_name,
      organiser_name: f.organiser_name,
      proof_url: f.proof_url ?? null,
      event: pick(f.event, EVENT_KEYS),
      placings: f.placings.map((p) => pick(p, PLACING_KEYS)),
    };
    const { error } = await d.service.rpc('submit_results_public', {
      p_form: form,
      p_digest: await digest(f.code),
      p_fp: await fingerprint(d.turnstileSecret, 'src:' + ip),
    });
    if (error) return fail(error.hint || 'server_error');
    return reply({
      ok: true,
      sent: await mail(d, email, receivedEmail(String(form.event.name ?? '').slice(0, 120))),
    });
  } catch {
    return fail('server_error', 500);
  }
}

// The owner's decision. The database checks the caller is the platform owner; this function only relays and sends the email.
// The sender's address comes back from the database for the email and is never put in the reply.
async function decide(d, f) {
  if (!d.resend) return fail('server_error', 500);
  if (typeof f.id !== 'string' || typeof f.created_at_exact !== 'string')
    return fail('bad_request');
  const { data, error } = await d.caller.rpc('admin_review_results_public', {
    p_id: f.id,
    p_decision: f.action,
    p_note: typeof f.note === 'string' && f.note ? f.note : null,
    p_check_method: typeof f.check_method === 'string' ? f.check_method : null,
    p_expected_created_at: f.created_at_exact,
  });
  if (error) return fail(error.hint || 'server_error', 403);
  const event = data.event_name;
  let linksHref = null;
  if (f.action === 'approve') {
    // Claim links for the people in the result (Seduh ID phase A). A failure here must not undo or hide the approval: the
    // results are public already, so the email goes out without links and the reply says so.
    const made = await d.service.rpc('results_public_make_claims', {
      p_submission_id: data.submission_id,
    });
    if (!made.error && typeof made.data === 'string' && /^[0-9a-f]{64}$/.test(made.data))
      linksHref = LINKS_URL + made.data;
  }
  const message =
    f.action === 'approve'
      ? approvedEmail(event, RESULTS_URL, linksHref)
      : declinedEmail(event, data.note);
  return reply({
    ok: true,
    status: data.status,
    sent: await mail(d, data.sender_email, message),
    ...(f.action === 'approve' ? { claim_links: linksHref !== null } : {}),
  });
}
