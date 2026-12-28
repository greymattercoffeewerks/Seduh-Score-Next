// claim-invite-sweep: emails each ticked registrant their OWN one-time Seduh ID claim link once their ID exists.
//
// Run by the platform's scheduler (pg_cron + net.http_post, like billing-reconcile) every few minutes: POST with the secret in
// the x-claim-cron header. verify_jwt is off; a missing or empty CLAIM_INVITE_CRON_SECRET refuses every call. The database
// does the choosing and minting (public.claim_invites_sweep_begin, service role only); this function sends one email each
// through Resend (secret RESEND_API_KEY), marks the sent ones done, and revokes the link of any whose send failed.
//
// Responses: 200 { ok, sent, failed } | 401 not_scheduled | 405 | 500 server_error. Logs carry counts and codes only: never an
// address, a token or Resend's message. The link is built from the fixed site origin.

import { createHash, timingSafeEqual } from 'node:crypto';
import { sendPersonalInvite } from './email.js';

export const SITE = 'https://www.seduhscore.com';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: HEADERS });

export function isScheduled(request, secret) {
  if (typeof secret !== 'string' || secret.length === 0) return false;
  const sent = request.headers.get('x-claim-cron') || '';
  if (sent.length === 0) return false;
  const digest = (v) => createHash('sha256').update(v).digest();
  return timingSafeEqual(digest(sent), digest(secret));
}

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  if (request.method !== 'POST') return json(405, { error: 'Use POST.' });
  if (!isScheduled(request, deps.cronSecret)) return json(401, { hint: 'not_scheduled' });
  if (!deps.resendApiKey) {
    log('error', 'claim_sweep_no_key', {});
    return json(500, { hint: 'server_error' });
  }
  const admin = deps.createAdminClient();
  let items;
  try {
    const { data, error } = await admin.rpc('claim_invites_sweep_begin', { p_limit: 50 });
    if (error) throw error;
    items = Array.isArray(data?.items) ? data.items : [];
  } catch (e) {
    log('error', 'claim_sweep_begin_failed', {
      code: typeof e?.code === 'string' ? e.code.slice(0, 40) : 'threw',
    });
    return json(500, { hint: 'server_error' });
  }
  const sentIds = [];
  const failedLinks = [];
  for (const item of items) {
    const ok =
      typeof item?.email === 'string' &&
      UUID_RE.test(String(item?.id)) &&
      UUID_RE.test(String(item?.link_id)) &&
      TOKEN_RE.test(String(item?.token));
    const res = ok
      ? await sendPersonalInvite(deps.fetch, deps.resendApiKey, item.email, {
          eventName: String(item.event_name ?? 'your event'),
          orgName: String(item.org_name ?? 'the organiser'),
          link: `${SITE}/id/claim/#${item.token}`,
        })
      : { ok: false, status: 'bad_item' };
    if (res.ok) sentIds.push(item.id);
    else {
      log('error', 'claim_sweep_send_failed', { status: res.status });
      if (UUID_RE.test(String(item?.link_id))) failedLinks.push(item.link_id);
    }
  }
  // Mark the sent ones done first: if this fails the person simply keeps an open link and is skipped until it expires.
  if (sentIds.length) {
    try {
      const { error } = await admin.rpc('claim_invites_sweep_done', { p_ids: sentIds });
      if (error)
        log('error', 'claim_sweep_done_failed', { code: String(error.code ?? '').slice(0, 40) });
    } catch {
      log('error', 'claim_sweep_done_failed', { code: 'threw' });
    }
  }
  if (failedLinks.length) {
    try {
      const { error } = await admin.rpc('claim_invites_sweep_revoke', { p_link_ids: failedLinks });
      if (error)
        log('error', 'claim_sweep_revoke_failed', { code: String(error.code ?? '').slice(0, 40) });
    } catch {
      log('error', 'claim_sweep_revoke_failed', { code: 'threw' });
    }
  }
  log('info', 'claim_sweep_done', { sent: sentIds.length, failed: failedLinks.length });
  return json(200, { ok: true, sent: sentIds.length, failed: failedLinks.length });
}
