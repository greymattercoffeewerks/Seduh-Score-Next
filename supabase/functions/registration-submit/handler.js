// registration-submit: the public registration form's one way in (competitor registration, owner decision 2026-12-08).
//
//   (1) checks the Cloudflare Turnstile token with Cloudflare (secret TURNSTILE_SECRET_KEY, set by the owner in the Edge
//       Function secrets; the page's site key is the build variable VITE_TURNSTILE_SITE_KEY). No token, a failed check or a
//       missing secret: refused, nothing is written and nothing is sent (it fails closed);
//   (2) calls public.submit_registration with the service role (the database door is executable by the service role only,
//       so the challenge cannot be skipped by calling the database directly); its refusals come back with their hint;
//   (3) sends the confirmation through Resend (registration_email_first_begin, then the email, then
//       registration_email_mark_sent). A failed email does not undo the registration: the answer says email 'failed' and the
//       page offers to try again through registration-email (id + reference, a minute later).
//
// Contract (POST JSON; the gateway checks the project's anon key):
//   { org_slug, event_id, contact, members, consent, website, turnstile_token }
//   200 { ok: true, registration: {...submit_registration's answer}, email: 'sent' | 'failed' }
//   400 bad_request | registration_invalid (with `field`) | registration_bad_request
//   403 turnstile_failed   404 registration_not_found
//   409 registration_already_registered | registration_not_open | registration_closed | registration_full | registration_event_closed
//   429 registration_too_busy   500 server_error   405 not POST
// Logs: codes only, never the email, the name, the reference or the token.

import { sendRegistrationEmail } from '../_shared/registrationEmail.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };

// The database's refusals: status and the words the page shows.
const REFUSALS = {
  registration_not_found: [404, 'This registration form could not be found.'],
  registration_not_open: [409, 'Registration is not open yet.'],
  registration_closed: [409, 'Registration has closed.'],
  registration_full: [409, 'Every place is taken.'],
  registration_event_closed: [409, 'This event is closed.'],
  registration_already_registered: [409, 'This email is already registered for this event.'],
  registration_too_busy: [
    429,
    'Many people are registering just now. Please try again in a few minutes.',
  ],
  registration_invalid: [400, 'Please check the form.'],
  registration_bad_request: [400, 'Please check the form.'],
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function readBody(request) {
  try {
    const text = await request.text();
    if (text.length > 12288) return null;
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const codeOf = (error) =>
  typeof error?.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code : null;

// Cloudflare's own check of the token. True only on an explicit success.
async function turnstileOk(deps, token, ip) {
  const form = new URLSearchParams({ secret: deps.turnstileSecret, response: token });
  if (ip) form.set('remoteip', ip);
  try {
    const res = await deps.fetch(SITEVERIFY_URL, { method: 'POST', body: form });
    if (!res.ok) return false;
    const out = await res.json();
    return out?.success === true;
  } catch {
    return false;
  }
}

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};

  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });

  const body = await readBody(request);
  const bad = json(400, { error: 'The request was not understood.', hint: 'bad_request' });
  if (!body) return bad;
  const slug = typeof body.org_slug === 'string' ? body.org_slug : '';
  const eventId = typeof body.event_id === 'string' ? body.event_id : '';
  const token = typeof body.turnstile_token === 'string' ? body.turnstile_token : '';
  if (!SLUG_RE.test(slug) || !UUID_RE.test(eventId)) return bad;

  // (1) the challenge, before anything is written or sent; no secret means no registrations (fail closed)
  if (!deps.turnstileSecret) {
    log('error', 'registration_submit_no_turnstile_secret', {});
    return json(500, SERVER_ERROR);
  }
  if (!token || token.length > 2048) {
    return json(403, {
      error: 'Please complete the check and try again.',
      hint: 'turnstile_failed',
    });
  }
  const ip = request.headers.get('cf-connecting-ip') ?? '';
  if (!(await turnstileOk(deps, token, ip))) {
    log('info', 'registration_submit_turnstile_failed', {});
    return json(403, {
      error: 'Please complete the check and try again.',
      hint: 'turnstile_failed',
    });
  }

  // (2) the registration, by the database's rules
  const admin = deps.createAdminClient();
  let registration;
  try {
    const { data, error } = await admin.rpc('submit_registration', {
      p_org_slug: slug,
      p_event_id: eventId,
      p_contact: body.contact ?? null,
      p_members: body.members ?? [],
      p_consent: body.consent === true,
      p_website: typeof body.website === 'string' ? body.website : '',
    });
    if (error) {
      const refusal = REFUSALS[error.hint];
      if (refusal) {
        log('info', 'registration_submit_refused', { hint: error.hint });
        const out = { error: refusal[1], hint: error.hint };
        if (error.hint === 'registration_invalid' && typeof error.details === 'string') {
          out.field = error.details.slice(0, 40);
        }
        return json(refusal[0], out);
      }
      log('error', 'registration_submit_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
    registration = data;
  } catch {
    log('error', 'registration_submit_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }

  // (3) the confirmation; the registration stands whatever happens here
  let email = 'failed';
  try {
    if (!deps.resendApiKey) {
      log('error', 'registration_submit_no_email_key', {});
    } else {
      const { data: payload, error } = await admin.rpc('registration_email_first_begin', {
        p_registration_id: registration.registration_id,
        p_reference: registration.reference,
      });
      if (error || !payload?.to) {
        log('error', 'registration_submit_email_begin_failed', { code: codeOf(error) });
      } else {
        const sent = await sendRegistrationEmail(deps.fetch, deps.resendApiKey, payload);
        if (sent.ok) {
          email = 'sent';
          const { error: markError } = await admin.rpc('registration_email_mark_sent', {
            p_registration_id: registration.registration_id,
          });
          if (markError)
            log('error', 'registration_email_mark_failed', { code: codeOf(markError) });
        } else {
          log('error', 'registration_submit_email_failed', { status: sent.status });
        }
      }
    }
  } catch {
    log('error', 'registration_submit_email_failed', { status: 'threw' });
  }

  log('info', 'registration_submit_ok', { email });
  return json(200, { ok: true, registration, email });
}
