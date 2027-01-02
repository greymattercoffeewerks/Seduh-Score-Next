import { FROM, RESEND_URL } from '../_shared/registrationEmail.js';
import { codeEmail, receivedEmail, declinedEmail, welcomeEmail, readyEmail } from './emails.js';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const reply = (data, status = 200) => Response.json(data, { headers, status });
const fail = (hint, status = 400) => reply({ hint }, status);
const encoder = new TextEncoder();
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
export function validForm(f) {
  return (
    validEmail(f.email) &&
    f.consent === true &&
    ['org_name', 'contact_name', 'country', 'size', 'display_name', 'slug'].every(
      (k) => typeof f[k] === 'string' && f[k].trim() && f[k].length <= 80 && !/\p{Cc}/u.test(f[k]),
    ) &&
    Array.isArray(f.formats) &&
    f.formats.length > 0 &&
    f.formats.length <= 5 &&
    f.formats.every((v) =>
      ['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh', 'Not sure'].includes(v),
    ) &&
    ['Community', 'Per-event', 'Annual'].includes(f.plan) &&
    /^\d{1,9}$/.test(f.events) &&
    typeof f.message === 'string' &&
    f.message.length <= 1500
  );
}
// The short form: the mailbox, the code, a name and an address. Everything else is asked inside the app.
export function validInstant(f) {
  return (
    validEmail(f.email) &&
    f.consent === true &&
    ['org_name', 'slug'].every(
      (k) => typeof f[k] === 'string' && f[k].trim() && f[k].length <= 80 && !/\p{Cc}/u.test(f[k]),
    ) &&
    typeof f.code === 'string' &&
    /^\d{6}$/.test(f.code)
  );
}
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
    if (raw.length > 12000) return fail('bad_request');
    const f = JSON.parse(raw);
    if (['approve', 'reject'].includes(f.action)) return await decide(d, f);
    if (!d.turnstileSecret || !d.resend) return fail('server_error', 500);
    const allow = async (bucket, limit) => {
      const { data, error } = await d.service.rpc('signup_allow', {
        p_bucket: await fingerprint(d.turnstileSecret, bucket),
        p_limit: limit,
      });
      return !error && data === true;
    };
    // Use the gateway-appended address, never a caller-supplied first hop.
    const ip = req.headers.get('x-forwarded-for')?.split(',').at(-1).trim() || 'unknown';
    if (f.action === 'slug' && typeof f.slug === 'string') {
      if (!(await allow('slug:' + ip, 120))) return fail('rate_limited', 429);
      const { data, error } = await d.service.rpc('org_slug_available', { slug: f.slug });
      return error ? fail('server_error', 500) : reply(data);
    }
    if (!validEmail(f.email) || !['code', 'submit', 'instant'].includes(f.action))
      return fail('bad_request');
    const email = f.email.toLowerCase();
    // A failed challenge can consume only the source IP's budget. Both actions use
    // single-use tokens, so a direct submit cannot exhaust another mailbox's attempts.
    if (!(await allow(f.action + ':ip:' + ip, 30))) return fail('rate_limited', 429);
    if (typeof f.token !== 'string' || !f.token || f.token.length > 2048)
      return fail('turnstile_failed');
    const check = await d.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: d.turnstileSecret, response: f.token }),
    });
    if (!check.ok || (await check.json()).success !== true) return fail('turnstile_failed');
    if (!(await allow(f.action + ':email:' + email, f.action === 'code' ? 3 : 6)))
      return fail('rate_limited', 429);
    const digest = (code) => fingerprint(d.turnstileSecret, 'code:' + email + ':' + code);
    if (f.action === 'code') {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
      const { error } = await d.service.rpc('signup_code', {
        p_email: email,
        p_digest: await digest(code),
      });
      if (error || !(await mail(d, email, codeEmail(code)))) return fail('email_failed', 502);
      return reply({ ok: true });
    }
    if (f.action === 'instant') return await instant(d, f, email, digest);
    if (!validForm(f) || typeof f.code !== 'string' || !/^\d{6}$/.test(f.code))
      return fail('bad_request');
    const { code, ...form } = f;
    delete form.token;
    delete form['cf-turnstile-response'];
    const { error } = await d.service.rpc('submit_org_signup_request', {
      p_form: form,
      p_digest: await digest(code),
    });
    if (error) return fail(error.hint || 'server_error');
    return reply({
      ok: true,
      sent: await mail(d, email, receivedEmail()),
    });
  } catch {
    return fail('server_error', 500);
  }
}

// Instant Community sign-up. The database decides whether this request may be approved at once
// (switch, name checks, daily cap). Anything it does not approve, or any step here that fails, leaves
// the request in the owner's queue, and the person is told it will be reviewed.
async function instant(d, f, email, digest) {
  if (!validInstant(f)) return fail('bad_request');
  const queued = async () =>
    reply({ ok: true, mode: 'queued', sent: await mail(d, email, receivedEmail()) });
  const { data, error } = await d.service.rpc('instant_org_signup', {
    p_form: { email, org_name: f.org_name, slug: f.slug },
    p_digest: await digest(f.code),
  });
  if (error) return fail(error.hint || 'server_error');
  if (!data?.auto) return queued();
  const admin = d.service.auth.admin;
  const created = await admin.createUser({
    email,
    email_confirm: true,
    app_metadata: { signup_request: data.id },
  });
  if (created.error) return queued();
  const done = await d.service.rpc('signup_auto_approve', { p_id: data.id });
  if (done.error) return queued();
  // A one-time token the page exchanges for a session, so the person lands signed in. Never sent by email.
  let tokenHash = null;
  try {
    const link = await admin.generateLink({ type: 'magiclink', email });
    if (link.data?.user?.id === done.data.owner_id)
      tokenHash = link.data.properties?.hashed_token ?? null;
  } catch {
    /* the page then offers the emailed code instead */
  }
  return reply({
    ok: true,
    mode: 'instant',
    slug: done.data.slug,
    tokenHash,
    sent: await mail(d, email, readyEmail(done.data.slug)),
  });
}

async function decide(d, f) {
  if (!d.resend) return fail('server_error', 500);
  const rpc = (name, args) => d.caller.rpc(name, { p_id: f.id, ...args });
  const refused = (error) => fail(error.hint || 'server_error', 403);
  if (f.action === 'reject') {
    const { data, error } = await rpc('admin_signup_request_reject', { p_note: f.note || null });
    if (error) return refused(error);
    return reply({
      ok: true,
      sent: await mail(d, data, declinedEmail(f.note)),
    });
  }
  const { data: request, error } = await rpc('admin_signup_prepare', { p_slug: f.slug });
  if (error) return refused(error);
  const admin = d.service.auth.admin;
  if (!request.exists) {
    const created = await admin.createUser({
      email: request.email,
      email_confirm: true,
      app_metadata: { signup_request: f.id },
    });
    if (created.error) return fail('account_state_unknown', 409);
  }
  const result = await rpc('admin_signup_request_approve', {
    p_slug_override: f.slug,
    p_plan: 'Community',
  });
  if (result.error) return refused(result.error);
  // From here the decision is committed. Mail failure must never prompt another approval.
  try {
    const { data } = await admin.generateLink({
      type: 'recovery',
      email: request.email,
      options: { redirectTo: 'https://www.seduhscore.com/app/' },
    });
    if (data.user?.id === result.data.owner_id && data.properties?.action_link) {
      return reply({
        ok: true,
        sent: await mail(
          d,
          request.email,
          welcomeEmail(result.data.slug, data.properties.action_link),
        ),
      });
    }
  } catch {
    /* report delivery failure below */
  }
  return reply({ ok: true, sent: false });
}
