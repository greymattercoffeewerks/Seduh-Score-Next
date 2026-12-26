// The competition info page: every call its two screens make (migration 20270128100000). Format-agnostic.
import { getSupabase } from './supabaseClient.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { describeRegistrationError } from './registrationApi.js';

export const RULES_BUCKET = 'event-rules';
export const MAX_RULES_BYTES = 5 * 1024 * 1024;

const HINT_WORDS = {
  info_rules_missing: 'The upload did not arrive. Try again.',
  info_update_length: 'An update is 1 to 500 characters.',
  info_update_limit: 'Delete an old update first: 30 at most.',
};

export class EventInfoError extends Error {}

export function describeEventInfoError(err) {
  if (err instanceof EventInfoError) return err.message;
  if (err?.code === '23514')
    return 'One of those is too long, or a link does not start with https://';
  return HINT_WORDS[err?.hint] ?? describeRegistrationError(err);
}

// Only an https link is ever put in an href, whatever the database returned.
export function safeHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

export function rulesUrl(client, path) {
  return path
    ? (client.storage.from(RULES_BUCKET).getPublicUrl(path).data?.publicUrl ?? null)
    : null;
}

async function run(query) {
  const { data, error } = await raceTimeout(query, DEFAULT_LOAD_TIMEOUT_MS);
  if (error) throw error;
  return data;
}

// ---- the public page ----

export function loadEventInfo(client, orgSlug, eventId) {
  return run(client.rpc('public_event_info', { p_org_slug: orgSlug, p_event_id: eventId }));
}

export function loadBriefingLink(client, orgSlug, eventId, reference) {
  return run(
    client.rpc('public_event_briefing_link', {
      p_org_slug: orgSlug,
      p_event_id: eventId,
      p_reference: reference,
    }),
  );
}

// ---- the organiser's side ----

export async function loadInfoSetup(eventId, client = getSupabase()) {
  const [page, updates] = await Promise.all([
    run(client.from('event_info_pages').select('*').eq('event_id', eventId).maybeSingle()),
    run(
      client
        .from('event_info_updates')
        .select('id, body, posted_at')
        .eq('event_id', eventId)
        .order('posted_at', { ascending: false }),
    ),
  ]);
  return { page: page ?? null, updates: updates ?? [] };
}

export function saveInfoPage(orgId, eventId, page, client = getSupabase()) {
  return run(
    client.rpc('save_event_info_page', { p_org_id: orgId, p_event_id: eventId, p_page: page }),
  );
}

export function postInfoUpdate(orgId, eventId, body, client = getSupabase()) {
  return run(
    client.rpc('post_event_info_update', { p_org_id: orgId, p_event_id: eventId, p_body: body }),
  );
}

export function deleteInfoUpdate(orgId, updateId, client = getSupabase()) {
  return run(client.rpc('delete_event_info_update', { p_org_id: orgId, p_update_id: updateId }));
}

function setRules(orgId, eventId, path, name, client) {
  return run(
    client.rpc('set_event_info_rules', {
      p_org_id: orgId,
      p_event_id: eventId,
      p_path: path,
      p_name: name,
    }),
  );
}

// The old file is removed after the page no longer points at it. A failed removal only leaves a stray file.
async function discard(path, client) {
  if (!path) return;
  try {
    await raceTimeout(client.storage.from(RULES_BUCKET).remove([path]), DEFAULT_LOAD_TIMEOUT_MS);
  } catch {
    /* a stray file, nothing the organiser needs to hear about */
  }
}

export async function uploadRules(orgId, eventId, file, previousPath, client = getSupabase()) {
  if (file.size > MAX_RULES_BYTES) throw new EventInfoError('The PDF is over 5 MB.');
  const head = await file.slice(0, 5).text();
  if (file.type !== 'application/pdf' || head !== '%PDF-') {
    throw new EventInfoError('Choose a PDF file.');
  }
  const path = `${orgId}/${eventId}/${crypto.randomUUID()}.pdf`;
  const { error } = await raceTimeout(
    client.storage
      .from(RULES_BUCKET)
      .upload(path, file, { contentType: 'application/pdf', upsert: false }),
    60000,
  );
  if (error) throw new EventInfoError('The PDF could not be uploaded. Try again.');
  try {
    await setRules(orgId, eventId, path, file.name, client);
  } catch (err) {
    // The database refused (an SQLSTATE), so nothing points at the new file: remove it, or strays fill the event's five
    // places. On a lost or timed-out answer the page may well point at it, so it stays.
    if (/^[0-9A-Z]{5}$/.test(err?.code ?? '')) await discard(path, client);
    throw err;
  }
  await discard(previousPath, client);
  return path;
}

export async function removeRules(orgId, eventId, previousPath, client = getSupabase()) {
  await setRules(orgId, eventId, null, null, client);
  await discard(previousPath, client);
}

// The link an organiser shares: the console page's own address plus the info page's hash route.
export function eventInfoUrl(orgSlug, eventId, location = window.location) {
  return `${location.origin}${location.pathname}#/info/${orgSlug}/${eventId}`;
}
