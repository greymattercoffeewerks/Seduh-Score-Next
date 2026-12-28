// seduh-join: step one of making a Seduh ID for a person who has NO roster entry (open sign-up, 26 Dec 2026).
//
// The person types an email on /id/claim/#join, passes the Cloudflare Turnstile check, and this function emails a 6 digit code.
// The page then verifies the code in the browser and calls public.join_seduh_id as the signed-in person. In order:
//   (1) per-address-of-caller budget (public.signup_allow, the org-signup table), then Turnstile;
//   (2) public.seduh_join_begin: the owner's switch (closed) and the daily cap (full), BEFORE any login or email exists;
//   (3) per-email budget, then the whole-door budget (codes_per_10_min from the switch row: the project's email limit is shared);
//   (4) find or create the login without a password; (4b) write the ticket join_seduh_id needs; (5) Auth emails the code (signInWithOtp, shouldCreateUser: false).
// The answer is the same whether or not the email already had a login. Logging: codes only, never the email or an Auth message.
//
// Contract (POST JSON, project key as the bearer): { email, token } -> 200 { ok: true }
// Errors { error, hint }: 400 bad_request | bad_email | turnstile_failed, 405, 429 rate_limited | join_full | email_rate_limited,
// 503 join_closed, 500 server_error, 502 email_send_failed.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };
const encoder = new TextEncoder();

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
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
const codeOf = (error) =>
  typeof error?.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code) ? error.code : null;
const isEmailTaken = (error) =>
  error?.code === 'email_exists' ||
  error?.code === 'user_already_exists' ||
  /already (been )?registered/i.test(error?.message ?? '');
const isRateLimited = (error) =>
  error?.status === 429 ||
  error?.code === 'over_email_send_rate_limit' ||
  error?.code === 'over_request_rate_limit';

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'Use POST.', hint: 'bad_request' });
  if (!deps.turnstileSecret) return json(500, SERVER_ERROR);

  let body;
  try {
    const text = await request.text();
    body = text.length > 4096 ? null : JSON.parse(text);
  } catch {
    body = null;
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json(400, { error: 'The request was not understood.', hint: 'bad_request' });
  }
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !EMAIL_RE.test(email)) {
    return json(400, { error: 'Enter a valid email address.', hint: 'bad_email' });
  }
  const challenge = typeof body.token === 'string' ? body.token : '';
  if (!challenge || challenge.length > 2048) {
    return json(400, {
      error: 'The robot check did not pass. Try again.',
      hint: 'turnstile_failed',
    });
  }

  const admin = deps.createAdminClient();
  const allow = async (bucket, limit) => {
    try {
      const { data, error } = await admin.rpc('signup_allow', {
        p_bucket: await fingerprint(deps.turnstileSecret, bucket),
        p_limit: limit,
      });
      return !error && data === true;
    } catch {
      return false;
    }
  };
  const tooMany = () =>
    json(429, {
      error: 'Too many tries just now. Wait a few minutes and try again.',
      hint: 'rate_limited',
    });

  // (1) the caller's own budget first, so a failed challenge can only spend the caller's budget; then Turnstile
  const ip = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown';
  if (!(await allow('join:ip:' + ip, 20))) return tooMany();
  try {
    const check = await deps.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: deps.turnstileSecret, response: challenge }),
    });
    if (!check.ok || (await check.json()).success !== true) {
      return json(400, {
        error: 'The robot check did not pass. Try again.',
        hint: 'turnstile_failed',
      });
    }
  } catch {
    return json(400, {
      error: 'The robot check did not pass. Try again.',
      hint: 'turnstile_failed',
    });
  }

  // (2) the owner's switch and the daily cap
  let gate;
  try {
    const { data, error } = await admin.rpc('seduh_join_begin');
    if (error) {
      log('error', 'seduh_join_begin_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
    gate = data;
  } catch {
    log('error', 'seduh_join_begin_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }
  if (gate?.status === 'closed') {
    return json(503, { error: 'Sign-up is not open yet.', hint: 'join_closed' });
  }
  if (gate?.status === 'full') {
    return json(429, {
      error: 'Sign-up is full for today. Try again tomorrow.',
      hint: 'join_full',
    });
  }
  if (gate?.status !== 'ok' || !Number.isInteger(gate.codes_per_10_min)) {
    log('error', 'seduh_join_begin_unexpected', { code: 'unknown_status' });
    return json(500, SERVER_ERROR);
  }

  // (3) the mailbox's budget and the whole door's budget (each try counts, a failed send included: on purpose)
  if (!(await allow('join:email:' + email, 3))) return tooMany();
  if (!(await allow('join:codes', gate.codes_per_10_min))) {
    log('info', 'seduh_join_door_busy', {});
    return tooMany();
  }

  // (4) the login: found, or created without a password (the person signs in by emailed code only)
  try {
    const { error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error && !isEmailTaken(error)) {
      log('error', 'seduh_join_create_user_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
  } catch {
    log('error', 'seduh_join_create_user_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }

  // (4b) the ticket join_seduh_id requires: written only now that the robot check and every budget passed
  try {
    const { error } = await admin.rpc('seduh_join_ticket', { p_email: email });
    if (error) {
      log('error', 'seduh_join_ticket_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
  } catch {
    log('error', 'seduh_join_ticket_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }

  // (5) the emailed code, by an anon-key client that can only email an existing login
  try {
    const { error } = await deps.createOtpClient().auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    if (error) {
      if (isRateLimited(error)) {
        return json(429, {
          error: 'Too many emails were sent just now. Wait a minute and try again.',
          hint: 'email_rate_limited',
        });
      }
      log('error', 'seduh_join_email_failed', { code: codeOf(error) });
      return json(502, {
        error: 'We could not send the email. Try again.',
        hint: 'email_send_failed',
      });
    }
  } catch {
    log('error', 'seduh_join_email_failed', { code: 'threw' });
    return json(502, {
      error: 'We could not send the email. Try again.',
      hint: 'email_send_failed',
    });
  }
  log('info', 'seduh_join_code_sent', {});
  return json(200, { ok: true });
}
