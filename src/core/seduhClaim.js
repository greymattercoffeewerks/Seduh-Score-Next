// Seduh ID claiming, the ORGANISER side (T-ID2.B3b): what the People screen asks the database about each person and the
// three things an organiser can do: send a claim link, see that one is open, cancel it. Format-agnostic, no business logic:
// the database (migration 20261118100000, CONVENTIONS.md "Seduh ID claim") decides every answer; this reduces it to words.
//
// The raw token is a bearer secret. `issueClaimLink` returns it ONCE; nothing here stores, logs or caches it, and the link
// puts it after the `#`, which a browser never sends to a server (so it is in no access log). A caller shows it once and lets
// it go. (The WhatsApp share is the one exception, by the organiser's own choice: wa.me receives the message text, so the
// People screen says so beside the button.)
import { getSupabase } from './supabaseClient.js';
import { invokeEdgeFunction } from './edgeFunction.js';

// seduh_claim_statuses refuses more than 500 ids in one call.
export const STATUS_CHUNK = 500;

export const CLAIM_STATES = ['no_identity', 'unavailable', 'can_issue', 'link_open', 'claimed'];

const HANDLE_SHAPE = /^[a-z0-9](-?[a-z0-9])*$/;

// Pure. Rebuilds one status row from known keys; an unknown state is treated as the cautious one (no controls).
export function normaliseStatus(row) {
  const state = CLAIM_STATES.includes(row?.state) ? row.state : 'unavailable';
  const expiresAt = typeof row?.expires_at === 'string' ? Date.parse(row.expires_at) : NaN;
  const handle =
    typeof row?.handle === 'string' && row.handle.length <= 30 && HANDLE_SHAPE.test(row.handle)
      ? row.handle
      : null;
  const emailUpdated =
    typeof row?.email_updated_at === 'string' ? Date.parse(row.email_updated_at) : NaN;
  return {
    state,
    emailUpdatedAt: Number.isFinite(emailUpdated) ? new Date(emailUpdated) : null,
    expiresAt: Number.isFinite(expiresAt) ? new Date(expiresAt) : null,
    handle: state === 'claimed' ? handle : null,
  };
}

// Reads the claim state of the organisation's people, in chunks, as a Map personId -> { state, expiresAt, handle }.
// Throws on any failure: a screen shows "could not check", never a guess.
export async function fetchClaimStatuses(orgId, personIds, client = getSupabase()) {
  const statuses = new Map();
  for (let i = 0; i < personIds.length; i += STATUS_CHUNK) {
    const { data, error } = await client.rpc('seduh_claim_statuses', {
      p_org_id: orgId,
      p_person_ids: personIds.slice(i, i + STATUS_CHUNK),
    });
    if (error) throw error;
    for (const row of Array.isArray(data) ? data : []) {
      if (typeof row?.person_id === 'string') statuses.set(row.person_id, normaliseStatus(row));
    }
  }
  return statuses;
}

// Makes a link for one person and returns the raw token. It replaces any open link of that person (the old one stops).
export async function issueClaimLink(personId, client = getSupabase()) {
  const { data, error } = await client.rpc('issue_seduh_claim_link', { p_person_id: personId });
  if (error) throw error;
  if (typeof data !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(data)) {
    throw new Error('The claim link was not in the expected form.');
  }
  return data;
}

export async function revokeClaimLink(personId, client = getSupabase()) {
  const { error } = await client.rpc('revoke_seduh_claim_link', { p_person_id: personId });
  if (error) throw error;
}

// Where the person opens it. The token goes in the fragment (after `#`) so it never reaches a server log.
export function claimLinkUrl(token, origin) {
  return `${origin}/id/claim/#${token}`;
}

// A share to WhatsApp (works with or without the app installed). The message names no one but the link.
export function whatsappShareUrl(url, firstName) {
  const hello = firstName ? `Hi ${firstName}, ` : '';
  return `https://wa.me/?text=${encodeURIComponent(
    `${hello}here is your link to claim your Seduh ID: ${url}`,
  )}`;
}

// Plain words for the People screen's row, one per state. `no_identity` says WHY (decision B3b): an identity is made when
// a published result is reviewed, never by adding a person to a roster.
export const CLAIM_STATE_TEXT = {
  no_identity:
    'No Seduh ID yet. One is made after this person’s results are published and reviewed.',
  unavailable: 'This Seduh ID cannot be claimed.',
  can_issue: 'Not claimed yet.',
  link_open: 'Claim link sent.',
  claimed: 'Claimed',
};

// The words for an organiser's refusal. The database's hints are stable snake_case; anything else is generic.
const CLAIM_ERROR_TEXT = {
  no_identity: 'This person has no Seduh ID yet, so there is nothing to claim.',
  identity_unavailable: 'This Seduh ID cannot be claimed.',
  identity_claimed: 'This Seduh ID has already been claimed.',
  no_open_link: 'There is no open claim link for this person.',
  bad_input: 'That could not be done. Reload the page and try again.',
};

export function describeClaimError(error) {
  if (error?.code === '42501') {
    return 'You cannot do that for this person. Reload the page, or ask the organisation’s owner.';
  }
  const hint = typeof error?.hint === 'string' ? error.hint : null;
  if (hint && CLAIM_ERROR_TEXT[hint]) return CLAIM_ERROR_TEXT[hint];
  return 'Something went wrong. Check your connection and try again.';
}

export const CLAIM_LINK_WARNING =
  'This link works once, for one person, and lets whoever holds it claim this Seduh ID. ' +
  'Send it only to that person. It stops working after 72 hours, and it cannot be shown again.';

export const WHATSAPP_NOTE =
  'Sharing on WhatsApp opens WhatsApp with the link in the message, so WhatsApp receives it. Copying it does not.';

// The claim rate of one organisation's people (Seduh ID nudge). Pure. People with no Seduh ID yet (`no_identity`) or an
// unclaimable one (`unavailable`) are not counted: there is nothing for them to claim. `toNudge` is everyone who has an ID
// and has not claimed it, whether or not a link is open. Counts only; the same shape the admin console shows per organisation.
export function summariseClaims(statuses) {
  let claimed = 0;
  let linkOpen = 0;
  let canIssue = 0;
  for (const status of statuses?.values?.() ?? []) {
    if (status.state === 'claimed') claimed += 1;
    else if (status.state === 'link_open') linkOpen += 1;
    else if (status.state === 'can_issue') canIssue += 1;
  }
  const eligible = claimed + linkOpen + canIssue;
  return {
    eligible,
    claimed,
    linkOpen,
    canIssue,
    toNudge: linkOpen + canIssue,
    percent: eligible === 0 ? null : Math.round((claimed / eligible) * 100),
  };
}

// True for a person who has a Seduh ID and has not claimed it (the sweep's filter).
export function needsNudge(status) {
  return status?.state === 'can_issue' || status?.state === 'link_open';
}

// One sentence for the People screen. Null when nobody has a Seduh ID yet (nothing to say, and no number to be wrong about).
export function claimSummaryText(summary) {
  if (!summary || summary.eligible === 0) return null;
  const { eligible, claimed, toNudge } = summary;
  const base = `${claimed} of ${eligible} with a Seduh ID ${claimed === 1 ? 'has' : 'have'} claimed it (${summary.percent}%).`;
  if (toNudge === 0) return `${base} Everyone has claimed.`;
  return `${base} ${toNudge} still ${toNudge === 1 ? 'needs' : 'need'} their link: tap Send claim link on each.`;
}

export const NUDGE_FILTER_LABEL = 'Show only people who have not claimed';

// ---- the EVENT claim link (spec: EVENT-CLAIM-LINK-SPEC.md): one reusable link per published event ----

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** Reads the state of an event's claim link: { canIssue, state: 'none'|'open'|'expired', expiresAt, listed }. Throws on failure. */
export async function fetchEventClaimLinkStatus(eventId, client = getSupabase()) {
  const { data, error } = await client.rpc('event_claim_link_status', { p_event_id: eventId });
  if (error) throw error;
  const expires = typeof data?.expires_at === 'string' ? Date.parse(data.expires_at) : NaN;
  return {
    canIssue: data?.can_issue === true,
    state: ['open', 'expired'].includes(data?.state) ? data.state : 'none',
    expiresAt: Number.isFinite(expires) ? new Date(expires) : null,
    listed: Number.isInteger(data?.listed) && data.listed >= 0 ? data.listed : 0,
    invites: Number.isInteger(data?.invites) && data.invites >= 0 ? data.invites : 0,
  };
}

/** Makes the event's link and returns the raw token ONCE (it replaces the old one, which stops working). */
export async function issueEventClaimLink(eventId, client = getSupabase()) {
  const { data, error } = await client.rpc('issue_event_claim_link', { p_event_id: eventId });
  if (error) throw error;
  if (typeof data !== 'string' || !TOKEN_SHAPE.test(data)) {
    throw new Error('The claim link was not in the expected form.');
  }
  return data;
}

export async function revokeEventClaimLink(eventId, client = getSupabase()) {
  const { error } = await client.rpc('revoke_event_claim_link', { p_event_id: eventId });
  if (error) throw error;
}

/** Emails the registrants who ticked "Email me my Seduh ID link" the link just made. { sent, failed }; throws with a hint on a refusal. */
export async function sendClaimInvites(eventId, token, client = getSupabase()) {
  const { data, error } = await invokeEdgeFunction(
    client,
    'claim-invite-send',
    { event_id: eventId, token },
    { timeoutMs: 60000 },
  );
  if (error?.timedOut)
    throw Object.assign(new Error('claim-invite-send timed out'), {
      hint: 'invites_still_sending',
    });
  if (error)
    throw Object.assign(new Error('claim-invite-send failed'), {
      hint: error.hint,
      code: error.status === 403 ? '42501' : undefined,
    });
  const whole = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
  return { sent: whole(data?.sent), failed: whole(data?.failed) };
}

/**
 * Runs right after results are published, with no press from the organiser: when the event has no claim link yet and
 * someone ticked "Email me my Seduh ID link", it makes the link and emails them once. It never replaces a link an
 * organiser already made (their raw link would stop working) and it never throws: publishing must not fail because
 * of this. Anyone it misses (a late tick, a failed send) is picked up by the button on the event card.
 * Answers { sent, failed } or null when it did nothing.
 */
export async function autoInviteAfterPublish(eventId, client = getSupabase(), api = {}) {
  try {
    const status = await (api.status ?? fetchEventClaimLinkStatus)(eventId, client);
    if (!status?.canIssue || status.state !== 'none' || status.invites < 1) return null;
    const token = await (api.issue ?? issueEventClaimLink)(eventId, client);
    return await (api.invite ?? sendClaimInvites)(eventId, token, client);
  } catch {
    return null;
  }
}

/** Where people open it. The token follows "#event/", so it never reaches a server log. */
export function eventClaimLinkUrl(token, origin) {
  return `${origin}/id/claim/#event/${token}`;
}

export function eventWhatsappShareUrl(url, eventName) {
  const what = eventName ? ` for ${eventName}` : '';
  return `https://wa.me/?text=${encodeURIComponent(`Claim your Seduh ID${what}. Find your name here: ${url}`)}`;
}

export const EVENT_CLAIM_WARNING =
  'Anyone with this link can ask to claim a name from this event, so share it only with the people who competed. ' +
  'Every claim is checked before it is approved. It stops working after 30 days and cannot be shown again; make a new link if you lose it.';

const EVENT_CLAIM_ERROR_TEXT = {
  results_not_published:
    'Publish the results first. The link lists the people in the published results.',
  event_is_test: 'A test event has no claim link.',
  no_open_link: 'There is no open claim link for this event.',
  invites_still_sending:
    'The emails are still being sent. Check again in a minute, and do not make a new link, or the emailed ones stop working.',
};

export function describeEventClaimError(error) {
  if (error?.code === '42501')
    return 'You cannot do that for this event. Reload the page, or ask the organisation’s owner.';
  const hint = typeof error?.hint === 'string' ? error.hint : null;
  return (
    (hint && EVENT_CLAIM_ERROR_TEXT[hint]) ||
    'Something went wrong. Check your connection and try again.'
  );
}
