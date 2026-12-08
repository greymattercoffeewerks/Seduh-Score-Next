// registration-email: sends the competitor registration confirmation (phase 3 of docs/specs/REGISTRATION-SPEC-DRAFT.md).
//
// Two ways in, both POST JSON (the gateway verifies the JWT, so a caller holds at least the project's anon key):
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

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF_RE =
  /^[A-Z0-9]{2,6}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$/;
export const FROM = 'Seduh Score <registrations@send.seduhscore.com>';
const RESEND_URL = 'https://api.resend.com/emails';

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

export function escapeHtml(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

// "14 Jan 2027, 09:14" in Brunei time: every organisation is in Brunei today; give organisations a time zone before one is not.
export function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Brunei',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

// The email itself, from the database's payload. Plain text first; the HTML says the same.
export function buildEmail(p) {
  const test = p.is_test ? 'TEST EVENT: this is a rehearsal, not a real registration.\n\n' : '';
  const fee = p.fee ?? {};
  const feeLines = [];
  if (fee.mode === 'deadline' && fee.due_at) {
    feeLines.push(
      `Please pay the entry fee by ${formatWhen(fee.due_at)} (Brunei time), quoting your reference.`,
    );
    feeLines.push('If it is not received by then, your place may be given up.');
  } else if (fee.mode === 'open') {
    feeLines.push('Please pay the entry fee to the organiser, quoting your reference.');
  }
  if (fee.note) feeLines.push(`From the organiser: ${fee.note}`);
  const subject = `${p.is_test ? '[TEST] ' : ''}Your registration for ${p.event_name}: ${p.reference}`;
  const text =
    test +
    `Hello,\n\n` +
    `Thank you for registering for ${p.event_name}, run by ${p.org_name}.\n\n` +
    `Your reference: ${p.reference}\n\n` +
    (feeLines.length ? feeLines.join('\n') + '\n\n' : '') +
    `Seduh Score takes no payment: the organiser collects any fee directly and confirms it.\n` +
    `Your details are shared with ${p.org_name} only. If you did not register, you can ignore this email.\n`;
  const html =
    (p.is_test
      ? `<p><strong>TEST EVENT:</strong> this is a rehearsal, not a real registration.</p>`
      : '') +
    `<p>Hello,</p>` +
    `<p>Thank you for registering for <strong>${escapeHtml(p.event_name)}</strong>, run by ${escapeHtml(p.org_name)}.</p>` +
    `<p>Your reference: <strong style="font-size:1.25em;letter-spacing:0.05em">${escapeHtml(p.reference)}</strong></p>` +
    feeLines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
    `<p>Seduh Score takes no payment: the organiser collects any fee directly and confirms it.<br>` +
    `Your details are shared with ${escapeHtml(p.org_name)} only. If you did not register, you can ignore this email.</p>`;
  return { subject, text, html };
}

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

  const { subject, text, html } = buildEmail(payload);
  try {
    const res = await deps.fetch(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [payload.to], subject, text, html }),
    });
    if (!res.ok) {
      log('error', 'registration_email_send_failed', { status: res.status });
      return json(502, {
        error: 'We could not send the email. Try again.',
        hint: 'email_send_failed',
      });
    }
  } catch {
    log('error', 'registration_email_send_failed', { status: 'threw' });
    return json(502, {
      error: 'We could not send the email. Try again.',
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
