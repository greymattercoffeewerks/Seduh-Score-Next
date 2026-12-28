// gtb-host-signin: lets a NEW Guess the Bean host sign in while public sign-up is switched off in Supabase Auth.
//
// The page first asks Auth for a magic link without creating a login. Only when Auth says there is no login does it call
// this function with a Cloudflare Turnstile token: the function makes a login without a password, and the page then asks
// for the magic link again. No email is sent from here, and no session or token is returned.
// The answer is the same whether or not the email already had a login. Logging: codes only, never the email.
//
// Contract (POST JSON, project key as the bearer): { email, token } -> 200 { ok: true }
// Errors { error, hint }: 400 bad_request | bad_email | turnstile_failed, 405, 429 rate_limited, 500 server_error.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };
const CHALLENGE_FAILED = {
  error: 'The robot check did not pass. Try again.',
  hint: 'turnstile_failed',
};
// per 10 minutes (public.signup_allow's window)
export const PER_CALLER = 10;
export const NEW_HOSTS_TOTAL = 30;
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
  if (!challenge || challenge.length > 2048) return json(400, CHALLENGE_FAILED);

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

  // the caller's own budget first, so a failed challenge can only spend the caller's budget; then Turnstile
  const ip = request.headers.get('x-forwarded-for')?.split(',').at(-1)?.trim() || 'unknown';
  if (!(await allow('gtb:ip:' + ip, PER_CALLER))) return tooMany();
  try {
    const check = await deps.fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: new URLSearchParams({ secret: deps.turnstileSecret, response: challenge }),
    });
    if (!check.ok || (await check.json()).success !== true) return json(400, CHALLENGE_FAILED);
  } catch {
    return json(400, CHALLENGE_FAILED);
  }

  // the whole door's budget: how many logins can be made in ten minutes
  if (!(await allow('gtb:new', NEW_HOSTS_TOTAL))) {
    log('info', 'gtb_host_signin_door_busy', {});
    return tooMany();
  }

  try {
    const { error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error && !isEmailTaken(error)) {
      log('error', 'gtb_host_signin_create_user_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
  } catch {
    log('error', 'gtb_host_signin_create_user_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }
  log('info', 'gtb_host_signin_ready', {});
  return json(200, { ok: true });
}
