// Competitor registration: every call the three registration screens make, in one place (migration
// 20261213100000, Edge Functions registration-submit and registration-email). Format-agnostic: a screen passes the
// words and the field list; nothing here names a format. Seduh Score takes no payment: "fee received" is the
// organiser's own note.
import { describeGatingError } from './errors.js';
import { invokeEdgeFunction } from './edgeFunction.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';
import { deriveRegistrationStatus } from './registrationGate.js';

// What the person is told for each refusal the database or the Edge Functions give (keyed by their `hint`).
const HINT_WORDS = {
  registration_not_found: 'This registration form could not be found.',
  registration_not_open: 'Registration is not open yet.',
  registration_closed: 'Registration has closed.',
  registration_full: 'Every place is taken.',
  registration_event_closed: 'This event is closed.',
  registration_already_registered: 'This email is already registered for this event.',
  registration_too_busy: 'Many people are registering just now. Please try again in a few minutes.',
  registration_invalid: 'Please check the form.',
  registration_bad_request: 'Please check the form.',
  registration_format: 'This type of event does not take registrations.',
  registration_on_roster: 'This registration is already on the roster.',
  registration_not_ready:
    'Only a registration with its place confirmed (fee received, or no fee due) can go on the roster.',
  registration_roster_taken:
    'Another registration is already on the roster under this name (two teams cannot share a name). Use Rename on this registration, then seed it again.',
  registration_name_taken:
    'That name is already taken in this event (a team on the roster or another registration). Pick a different one.',
  registration_roster_ref: 'That roster entry is not in this event.',
  registration_fee_date: 'That is not a real payment date.',
  turnstile_failed: 'We could not check that you are a person. Please try again.',
  email_limit: 'Too many emails for this registration. Please wait a minute and try again.',
  not_allowed: 'You are not allowed to do that.',
};
const NO_ANSWER =
  'No answer from the server. It may or may not have gone through, so check your email before you try again.';
const NO_ANSWER_ORGANISER =
  'No answer from the server. It may or may not have gone through: refresh the list to see.';
const GENERIC = 'Something went wrong. Try again.';

export function describeRegistrationHint(hint) {
  return HINT_WORDS[hint] ?? GENERIC;
}

// A thrown organiser-side error, as words.
export function describeRegistrationError(err) {
  const gating = describeGatingError(err);
  if (gating) return gating.message;
  // A call that ran out of time may still have gone through: say so (raceTimeout marks it `timedOut`).
  if (err?.timedOut) return NO_ANSWER_ORGANISER;
  // A phone number the roster refuses (core/registry.js PhoneError): its own words say what to fix.
  if (err?.name === 'PhoneError') return `Could not add to the roster. ${err.message}`;
  return HINT_WORDS[err?.hint] ?? GENERIC;
}

async function rpc(client, name, args) {
  const { data, error } = await raceTimeout(client.rpc(name, args), DEFAULT_LOAD_TIMEOUT_MS);
  if (error) throw error;
  return data;
}

// ---- the public form ----

// The form's facts, or null when there is no such form (wrong link). Throws when it could not be asked.
export async function loadRegistrationForm(client, orgSlug, eventId) {
  return rpc(client, 'public_registration_form', { p_org_slug: orgSlug, p_event_id: eventId });
}

// { ok: true, registration, email } or { ok: false, message, hint, field }. Never throws.
export async function submitRegistration(client, body) {
  const { data, error } = await invokeEdgeFunction(client, 'registration-submit', body, {
    timeoutMs: 25000,
  });
  if (!error && data?.ok) return { ok: true, registration: data.registration, email: data.email };
  if (error?.timedOut || error?.offline)
    return { ok: false, message: NO_ANSWER, hint: 'no_answer' };
  const hint = error?.hint ?? error?.payload?.hint;
  return {
    ok: false,
    message: describeRegistrationHint(hint),
    hint,
    field: typeof error?.payload?.field === 'string' ? error.payload.field : undefined,
  };
}

// The person who just registered asks for the confirmation again (id + reference). Resolves true or false.
export async function requestConfirmationAgain(client, registrationId, reference) {
  const { data } = await invokeEdgeFunction(
    client,
    'registration-email',
    { registration_id: registrationId, reference },
    { timeoutMs: 25000 },
  );
  return Boolean(data?.ok);
}

// ---- the organiser's side ----

export async function loadRegistrationSettings(client, eventId) {
  const { data, error } = await raceTimeout(
    client.from('registration_settings').select('*').eq('event_id', eventId).maybeSingle(),
    DEFAULT_LOAD_TIMEOUT_MS,
  );
  if (error) throw error;
  return data ?? null;
}

export async function saveRegistrationSettings(client, orgId, eventId, s) {
  await rpc(client, 'save_registration_settings', {
    p_org_id: orgId,
    p_event_id: eventId,
    p_is_open: s.isOpen,
    p_place_limit: s.placeLimit,
    p_closes_at: s.closesAt,
    p_fee_mode: s.feeMode,
    p_fee_deadline_hours: s.feeMode === 'deadline' ? s.feeDeadlineHours : null,
    p_fee_note: s.feeNote,
    p_ref_prefix: s.refPrefix,
    p_auto_release: s.autoRelease,
  });
}

const LIST_COLUMNS =
  'id, reference, contact, members, email, registered_at, fee_received_on, fee_note, withdrawn_at, on_roster_at, roster_ref, email_sends, email_sent_at';

export async function listRegistrations(client, eventId) {
  const { data, error } = await raceTimeout(
    client
      .from('event_registrations')
      .select(LIST_COLUMNS)
      .eq('event_id', eventId)
      .order('registered_at', { ascending: true }),
    DEFAULT_LOAD_TIMEOUT_MS,
  );
  if (error) throw error;
  return data ?? [];
}

// receivedOn: 'YYYY-MM-DD', or null to take the tick off.
export function setRegistrationFee(client, orgId, registrationId, receivedOn, note = null) {
  return rpc(client, 'set_registration_fee', {
    p_org_id: orgId,
    p_registration_id: registrationId,
    p_received_on: receivedOn,
    p_note: note,
  });
}

export function setRegistrationWithdrawn(client, orgId, registrationId, withdrawn) {
  return rpc(client, 'set_registration_withdrawn', {
    p_org_id: orgId,
    p_registration_id: registrationId,
    p_withdrawn: withdrawn,
  });
}

// The organiser fixes the name on a registration (the team name for a team format, else the person's name), e.g. when
// two teams chose the same one. Refused once it is on the roster, or when the name is taken.
export function renameRegistration(client, orgId, registrationId, name) {
  return rpc(client, 'rename_registration', {
    p_org_id: orgId,
    p_registration_id: registrationId,
    p_name: name,
  });
}

// Record that a READY registration is now on the roster (an event entry, or a BTC team, in the same event).
export function markRegistrationOnRoster(client, orgId, registrationId, rosterRef) {
  return rpc(client, 'mark_registration_on_roster', {
    p_org_id: orgId,
    p_registration_id: registrationId,
    p_roster_ref: rosterRef,
  });
}

// The organiser's "send it again". Resolves { ok } or { ok: false, message }.
export async function resendRegistrationEmail(client, orgId, registrationId) {
  const { data, error } = await invokeEdgeFunction(
    client,
    'registration-email',
    { registration_id: registrationId, org_id: orgId },
    { timeoutMs: 25000 },
  );
  if (!error && data?.ok) return { ok: true };
  if (error?.timedOut || error?.offline) return { ok: false, message: NO_ANSWER };
  return { ok: false, message: describeRegistrationHint(error?.hint) };
}

// ---- reading a row ----

export const STATUS_LABEL = Object.freeze({
  ready: 'Ready',
  awaiting_payment: 'Awaiting payment',
  lapsed: 'Lapsed',
  on_roster: 'On roster',
  withdrawn: 'Withdrawn',
});

// { status, hoursLeft } for a stored row and the event's settings (the same rule the database uses).
export function statusOf(row, settings, now = Date.now()) {
  return deriveRegistrationStatus(
    {
      registeredAt: row.registered_at,
      feeReceivedAt: row.fee_received_on,
      withdrawnAt: row.withdrawn_at,
      onRosterAt: row.on_roster_at,
    },
    { mode: settings?.fee_mode ?? 'none', deadlineHours: settings?.fee_deadline_hours ?? null },
    now,
  );
}

// `titleKey` is the contact field the event's field list names a registration by (its spec's `titleKey`).
export function registrantName(row, titleKey = 'name') {
  return row.contact?.[titleKey] || row.email;
}

// Does this registration hold a place? The JS twin of app.registration_holds_place: not withdrawn, and not lapsed on an
// event that releases unpaid places.
export function holdsPlace(row, settings, now = Date.now()) {
  if (row.withdrawn_at) return false;
  return !(settings?.auto_release && statusOf(row, settings, now).status === 'lapsed');
}

// The link an organiser shares: the console page's own address plus the form's hash route.
export function registrationFormUrl(orgSlug, eventId, location = window.location) {
  return `${location.origin}${location.pathname}#/register/${orgSlug}/${eventId}`;
}
