// claim-invite-send: emails the registrants who ticked "Email me my Seduh ID link" the event's claim link (spec part 2).
//
// POST { event_id, token } with the ORGANISER's own token in Authorization. `token` is the raw event claim link they just made
// (it is never stored, so the organiser's browser sends it). The database decides everything (public.claim_invites_begin, run
// as the organiser): membership, that this is the event's live link, that results are published. It returns the addresses
// once and stamps them as sent; this function then sends one email each through Resend (secret RESEND_API_KEY) and
// releases any whose send failed so the organiser can try again.
//
// Responses: 200 { ok, sent, failed } | 400 bad_request | 401 not_signed_in | 403 not_allowed | 409 link_invalid |
//            results_not_published | 405 | 500 server_error. Logs carry counts and codes only: never an address, the token
// or Resend's message. The link in the email is built from the allowed site origin, never from the request.

import { sendClaimInvite } from './email.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const SITE = 'https://www.seduhscore.com';
const SERVER_ERROR = { error: 'Something went wrong. Try again.', hint: 'server_error' };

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
const codeOf = (e) =>
  typeof e?.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(e.code) ? e.code : null;

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });

  const body = await readBody(request);
  const eventId = typeof body?.event_id === 'string' ? body.event_id : '';
  const token = typeof body?.token === 'string' ? body.token : '';
  if (!body || !UUID_RE.test(eventId) || !TOKEN_RE.test(token)) {
    return json(400, { error: 'The request was not understood.', hint: 'bad_request' });
  }
  const auth = request.headers.get('authorization') ?? '';
  if (!/^Bearer\s+\S+$/i.test(auth))
    return json(401, { error: 'Sign in first.', hint: 'not_signed_in' });
  if (!deps.resendApiKey) {
    log('error', 'claim_invite_no_key', {});
    return json(500, SERVER_ERROR);
  }

  const user = deps.createUserClient(auth);
  let begun;
  try {
    const { data, error } = await user.rpc('claim_invites_begin', {
      p_event_id: eventId,
      p_token: token,
    });
    if (error) {
      if (error.code === '42501')
        return json(403, { error: 'You cannot do that for this event.', hint: 'not_allowed' });
      if (error.hint === 'link_invalid' || error.hint === 'results_not_published') {
        return json(409, { error: 'Make a new claim link and try again.', hint: error.hint });
      }
      log('error', 'claim_invite_begin_failed', { code: codeOf(error) });
      return json(500, SERVER_ERROR);
    }
    begun = data;
  } catch {
    log('error', 'claim_invite_begin_failed', { code: 'threw' });
    return json(500, SERVER_ERROR);
  }

  const items = Array.isArray(begun?.items) ? begun.items : [];
  const link = `${SITE}/id/claim/#event/${token}`;
  const parts = {
    eventName: String(begun?.event_name ?? 'your event'),
    orgName: String(begun?.org_name ?? 'the organiser'),
    link,
  };
  const failedIds = [];
  let sent = 0;
  for (const item of items) {
    const res =
      typeof item?.email === 'string' && typeof item?.id === 'string'
        ? await sendClaimInvite(deps.fetch, deps.resendApiKey, item.email, parts)
        : { ok: false, status: 'bad_item' };
    if (res.ok) sent += 1;
    else {
      log('error', 'claim_invite_send_failed', { status: res.status });
      if (typeof item?.id === 'string' && UUID_RE.test(item.id)) failedIds.push(item.id);
    }
  }
  if (failedIds.length) {
    try {
      const { error } = await user.rpc('claim_invites_release', {
        p_event_id: eventId,
        p_ids: failedIds,
      });
      if (error) log('error', 'claim_invite_release_failed', { code: codeOf(error) });
    } catch {
      log('error', 'claim_invite_release_failed', { code: 'threw' });
    }
  }
  log('info', 'claim_invite_done', { sent, failed: failedIds.length });
  return json(200, { ok: true, sent, failed: failedIds.length });
}
