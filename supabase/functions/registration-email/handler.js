// registration-email: sends the competitor registration confirmation (phase 3 of docs/specs/REGISTRATION-SPEC-DRAFT.md).
//
// Two ways in, both POST JSON (index.ts checks the caller holds one of the project's public keys; the gateway JWT check is off):
//   (A) the person who just registered: { registration_id, reference }. The page has both from submit_registration's
//       answer. The DATABASE decides (public.registration_email_first_begin, service role only): the reference must
//       match, within 30 minutes of registering, until one is sent (three tries, a minute apart). Anything else gets the same 404.
//       NOTE: whoever fills in the public form chooses the address, so this path can send a confirmation (at most three tries, a minute apart) to an address
//       its owner did not type. The email therefore carries no text the registrant wrote (no name, no team name).
//   (B) an organiser's "send it again": { registration_id, org_id } with the organiser's own token in Authorization.
//       public.registration_email_resend_begin is called with their token (auth.uid() is them): a member of the event's organisation, at most 5 sends and
//       one a minute. Its refusals come back as 403 / 429.
// Then the email goes out through Resend (secret RESEND_API_KEY, set by the owner in the Edge Function secrets, never
// in the repo), from registrations@send.seduhscore.com, and the send is stamped (registration_email_mark_sent).
//
// Responses: 200 { ok: true } | 400 bad_request | 403 not_allowed | 404 not_found | 405 | 429 email_limit
//            | 500 server_error | 502 email_send_failed. The email holds the reference, the event and the fee note and
// deadline; never a date of birth or a teammate's details (the payload has none). Logs carry codes only: never the
// email address, the reference or a Resend message.
//
// Plain ES module with injected dependencies (index.ts wires the real clients and fetch), so vitest drives every branch.

import { sendRegistrationEmail } from '../_shared/registrationEmail.js';
export { FROM, buildEmail, escapeHtml } from '../_shared/registrationEmail.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_RE =
  /^[A-Z0-9]{2,6}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;

const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };
const NOT_FOUND = { error: 'This registration could not be found.', hint: 'not_found' };

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (text.length > 1024) return null;
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const codeOf = (error) =>
  typeof error?.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code : null;

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};

  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });

  const body = await readBody(request);
  const id = typeof body?.registration_id === 'string' ? body.registration_id : '';
  if (!body || !UUID_RE.test(id)) {
    return json(400, { error: 'The request was not understood.', hint: 'bad_request' });
  }

  const apiKey = deps.resendApiKey;
  if (!apiKey) {
    log('error', 'registration_email_no_key', {});
    return json(500, SERVER_ERROR);
  }

  const admin = deps.createAdminClient();
  let payload;
  try {
    if (typeof body.org_id === 'string') {
      // (B) the organiser, as themselves
      if (!UUID_RE.test(body.org_id)) {
        return json(400, { error: 'The request was not understood.', hint: 'bad_request' });
      }
      const auth = request.headers.get('authorization') ?? '';
      const user = deps.createUserClient(auth);
      const { data, error } = await user.rpc('registration_email_resend_begin', {
        p_org_id: body.org_id,
        p_registration_id: id,
      });
      if (error) {
        if (error.hint === 'registration_email_limit') {
          return json(429, {
            error: 'This email was sent just now or too many times. Try again later.',
            hint: 'email_limit',
          });
        }
        if (error.code === '42501' || error.hint === 'registration_withdrawn') {
          return json(403, { error: 'You cannot send this email.', hint: 'not_allowed' });
        }
        log('error', 'registration_email_resend_failed', { code: codeOf(error) });
        return json(500, SERVER_ERROR);
      }
      payload = data;
    } else {
      // (A) the person who registered: id + reference, once, within 30 minutes
      const reference = typeof body.reference === 'string' ? body.reference : '';
      if (!REF_RE.test(reference)) return json(404, NOT_FOUND);
      const { data, error } = await admin.rpc('registration_email_first_begin', {
        p_registration_id: id,
        p_reference: reference,
      });
      if (error) {
        log('error', 'registration_email_begin_failed', { code: codeOf(error) });
        return json(500, SERVER_ERROR);
      }
      if (!data) return json(404, NOT_FOUND);
      payload = data;
    }
  } catch {
    log('error', 'registration_email_begin_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }
  if (!payload?.to) {
    log('error', 'registration_email_no_payload', {});
    return json(500, SERVER_ERROR);
  }

  const sent = await sendRegistrationEmail(deps.fetch, apiKey, payload);
  if (!sent.ok) {
    log('error', 'registration_email_send_failed', { status: sent.status });
    return json(502, {
      error: 'We could not send the email. Try again in a minute.',
      hint: 'email_send_failed',
    });
  }

  try {
    const { error } = await admin.rpc('registration_email_mark_sent', { p_registration_id: id });
    if (error) log('error', 'registration_email_mark_failed', { code: codeOf(error) });
  } catch {
    log('error', 'registration_email_mark_failed', { code: 'threw' });
  }
  log('info', 'registration_email_sent', {});
  return json(200, { ok: true });
}
