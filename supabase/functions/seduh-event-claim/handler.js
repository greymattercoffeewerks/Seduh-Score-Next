// seduh-event-claim: step zero of claiming a Seduh ID from an EVENT link (spec: EVENT-CLAIM-LINK-SPEC.md).
//
// The person opened the event's claim link and tapped their name. This function turns that tap into an ordinary personal
// claim link (2 hours, single use) by calling public.seduh_event_claim_mint (service role only), and hands the raw token back.
// The page then runs the usual claim steps with it (seduh-claim emails a code, claim_seduh_id decides). Nothing here proves
// who the person is, and nothing here grants an ID: `claim_seduh_id` still applies the claimant check, the trusted-email test
// and the operator approval to whatever token this returns.
//
// Contract (POST, JSON, anyone holding a project key): { token, key } -> 200 { ok: true, token }
// Errors are { error, hint }:
//   400 bad_request | 404 link_invalid | not_found | 410 link_expired | identity_unavailable
//   409 identity_claimed | claim_pending | has_personal_link   429 too_many   405 not POST   500 server_error
// Logging: hints only. Never the tokens or the key (the tests assert that).

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const KEY_RE = /^[0-9a-f]{64}$/;

const REFUSALS = {
  invalid: [404, 'This claim link is not valid.', 'link_invalid'],
  not_found: [404, 'That name is not on this list.', 'not_found'],
  expired: [410, 'This claim link has expired. Ask the organiser for a new one.', 'link_expired'],
  unavailable: [410, 'This Seduh ID cannot be claimed.', 'identity_unavailable'],
  claimed: [409, 'This Seduh ID has already been claimed.', 'identity_claimed'],
  waiting: [409, 'A claim for this name is already waiting for approval.', 'claim_pending'],
  has_link: [
    409,
    'The organiser already sent a personal link for this name. Use that one.',
    'has_personal_link',
  ],
  too_many: [429, 'Too many tries for this name. Try again later.', 'too_many'],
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
    if (text.length > 1024) return null;
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });

  const body = await readBody(request);
  if (!body) return json(400, { error: 'The request was not understood.', hint: 'bad_request' });
  const token = typeof body.token === 'string' ? body.token : '';
  const key = typeof body.key === 'string' ? body.key : '';
  if (!TOKEN_RE.test(token))
    return json(404, { error: REFUSALS.invalid[1], hint: REFUSALS.invalid[2] });
  if (!KEY_RE.test(key))
    return json(404, { error: REFUSALS.not_found[1], hint: REFUSALS.not_found[2] });

  let answer;
  try {
    const { data, error } = await deps
      .createAdminClient()
      .rpc('seduh_event_claim_mint', { p_token: token, p_key: key });
    if (error) {
      log('error', 'seduh_event_claim_mint_failed', {
        code: typeof error.code === 'string' ? error.code.slice(0, 20) : null,
      });
      return json(500, SERVER_ERROR);
    }
    answer = data;
  } catch {
    log('error', 'seduh_event_claim_mint_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }

  if (answer?.status === 'ok' && typeof answer.token === 'string' && TOKEN_RE.test(answer.token)) {
    log('info', 'seduh_event_claim_minted', {});
    return json(200, { ok: true, token: answer.token });
  }
  const refusal = REFUSALS[answer?.status];
  if (!refusal) {
    log('error', 'seduh_event_claim_unexpected', { code: 'unknown_status' });
    return json(500, SERVER_ERROR);
  }
  log('info', 'seduh_event_claim_refused', { hint: refusal[2] });
  return json(refusal[0], { error: refusal[1], hint: refusal[2] });
}
