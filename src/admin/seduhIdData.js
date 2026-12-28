// What the Seduh ID operator screens read, checked before it is drawn, and the words for it. Pure: no DOM, no requests.
// D-A4 as amended 2026-12-16 (Q1 = b): names only for people in an open item; never a phone, a score or a placing.
// An answer of the wrong shape is null, so nothing is half-drawn; a field not named here is never drawn.

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const textOrNull = (value) => (typeof value === 'string' && value !== '' ? value : null);
const intOrNull = (value) => (Number.isSafeInteger(value) ? value : null);

export const REASONS = Object.freeze([
  ['duplicate_person', 'Duplicate person'],
  ['phone_changed', 'Phone changed'],
  ['recycled_number', 'Recycled number'],
  ['other', 'Other'],
]);

export const KINDS = Object.freeze([
  ['erasure', 'Erasure'],
  ['objection', 'Objection'],
  ['access', 'Access'],
  ['correction', 'Correction'],
]);

export const FORMAT_NAMES = Object.freeze({
  cup_taster: 'Cup Taster',
  btc: 'BTC',
  throwdown: 'Throwdown',
});
export const formatName = (id) => (Object.hasOwn(FORMAT_NAMES, id) ? FORMAT_NAMES[id] : String(id));

export function readPerson(row) {
  if (row === null || typeof row !== 'object' || typeof row.id !== 'string') return null;
  if (!Array.isArray(row.organisations) || !isCount(row.entries)) return null;
  return {
    id: row.id,
    number: intOrNull(row.number),
    handle: textOrNull(row.handle),
    name: textOrNull(row.name),
    status: textOrNull(row.status),
    country: textOrNull(row.country),
    since: textOrNull(row.since),
    organisations: row.organisations.map(String),
    entries: row.entries,
    profile: textOrNull(row.profile),
    requestDaysLeft: intOrNull(row.request_days_left),
  };
}

export const seduhNumber = (number) =>
  number === null ? 'Unclaimed' : `#${String(number).padStart(4, '0')}`;
// `#0042 · @aqil` for a claimed person; an unclaimed one has no number, only the start of its id.
export function label(person) {
  if (person.number === null) return `Unclaimed · ${person.id.slice(0, 8)}`;
  const number = seduhNumber(person.number);
  return person.handle ? `${number} · @${person.handle}` : number;
}
export const shortNumber = (person) =>
  person.number === null ? 'the unclaimed ID' : seduhNumber(person.number);
export const personName = (person) => person.name ?? 'Name removed';
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const daysLeft = (n) =>
  n < 0 ? `${plural(-n, 'day')} overdue` : `${plural(n, 'day')} left`;

// A list answer, every row read by `read`; null when any row is not what the function documents.
export function readRows(data, read) {
  if (!Array.isArray(data)) return null;
  const rows = data.map(read);
  return rows.includes(null) ? null : rows;
}

export function readCandidate(row) {
  const kept = readPerson(row?.kept);
  const merged = readPerson(row?.merged);
  if (!kept || !merged || !isCount(row.score)) return null;
  return {
    kept,
    merged,
    score: row.score,
    nameMatch: String(row.name_match),
    cafeMatch: typeof row.cafe_match === 'boolean' ? row.cafe_match : null,
    countryMatch: typeof row.country_match === 'boolean' ? row.country_match : null,
    bothClaimed: row.both_claimed === true,
  };
}

export const readRegisterRow = (row) => readPerson(row?.person);

export function readDispute(row) {
  if (!Number.isSafeInteger(row?.dispute_id) || typeof row.identity_id !== 'string') return null;
  return {
    id: row.dispute_id,
    identityId: row.identity_id,
    number: intOrNull(row.number),
    name: textOrNull(row.name),
    format: String(row.format),
    eventDate: textOrNull(row.event_date),
    orgName: String(row.org_name ?? ''),
    reason: textOrNull(row.reason),
    openedAt: textOrNull(row.opened_at),
    stillMatches: row.still_matches === true,
  };
}

export function readClaimRequest(row) {
  if (!Number.isSafeInteger(row?.id) || typeof row.handle !== 'string') return null;
  if (row.reason !== 'no_roster_email' && row.reason !== 'email_edited') return null;
  return {
    id: row.id,
    name: textOrNull(row.display_name),
    orgName: String(row.org_name ?? ''),
    handle: row.handle,
    reason: row.reason,
    requestedAt: textOrNull(row.requested_at),
    emailHint: ['registration', 'roster', 'admin_fixed'].includes(row.email_hint)
      ? row.email_hint
      : 'none',
  };
}

// A stuck claim (admin_claim_stuck): a refused attempt, or codes sent and no claim. The attempted email arrives MASKED.
export function readStuckClaim(row) {
  if (row?.kind !== 'refused' && row?.kind !== 'no_claim') return null;
  if (typeof row.link_id !== 'string' || typeof row.identity_id !== 'string') return null;
  if (row.kind === 'refused') {
    if (!Number.isSafeInteger(row.refusal_id)) return null;
    if (row.reason !== 'email_mismatch' && row.reason !== 'organiser_cannot_claim') return null;
  }
  return {
    kind: row.kind,
    refusalId: row.kind === 'refused' ? row.refusal_id : null,
    linkId: row.link_id,
    identityId: row.identity_id,
    name: textOrNull(row.display_name),
    orgName: String(row.org_name ?? ''),
    reason: row.kind === 'refused' ? row.reason : null,
    attempts: Number.isSafeInteger(row.attempts) ? row.attempts : 0,
    lastAt: textOrNull(row.last_at),
    emailMasked: textOrNull(row.email_masked),
    codeSends: Number.isSafeInteger(row.code_sends) ? row.code_sends : 0,
    expiresAt: textOrNull(row.expires_at),
  };
}

export function readRequest(row) {
  if (!Number.isSafeInteger(row?.request_id) || typeof row.identity_id !== 'string') return null;
  if (!Number.isSafeInteger(row.days_left) || !Number.isSafeInteger(row.ack_days_left)) return null;
  return {
    id: row.request_id,
    identityId: row.identity_id,
    number: intOrNull(row.number),
    name: textOrNull(row.name),
    kind: String(row.kind),
    receivedOn: String(row.received_on),
    acknowledged: textOrNull(row.acknowledged_at) !== null,
    ackDaysLeft: row.ack_days_left,
    daysLeft: row.days_left,
    note: textOrNull(row.note),
  };
}

export function readQueueCounts(data) {
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (row === null || typeof row !== 'object') return null;
  const keys = [
    'candidates',
    'candidates_strong',
    'requests_open',
    'disputes_pending',
    'multi_org',
  ];
  if (!keys.every((key) => isCount(row[key]))) return null;
  return {
    ...Object.fromEntries(keys.map((key) => [key, row[key]])),
    oldestDaysLeft: intOrNull(row.oldest_days_left),
  };
}

export function readPersonPage(data) {
  const person = readPerson(data);
  if (!person || !Array.isArray(data.links)) return null;
  const links = [];
  for (const link of data.links) {
    if (typeof link?.person_id !== 'string' || typeof link?.org_name !== 'string') return null;
    links.push({
      personId: link.person_id,
      orgName: link.org_name,
      formats: Object.entries(link.formats ?? {}).map(([id, n]) => [formatName(id), Number(n)]),
    });
  }
  return { ...person, links, openItem: data.open_item === true };
}

// The sign-up figures (`admin_seduh_signups`): one row of seven whole non-negative numbers, or null when it is anything else.
export const SIGNUP_KEYS = Object.freeze([
  'identities_active',
  'accounts_open',
  'accounts_organiser_link',
  'accounts_self_signup',
  'joined_today',
  'joined_7_days',
  'identities_self_signup',
]);

export function readSignups(data) {
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (row === null || typeof row !== 'object') return null;
  const out = {};
  for (const key of SIGNUP_KEYS) {
    const value = row[key];
    if (!Number.isSafeInteger(value) || value < 0) return null;
    out[key] = value;
  }
  return out;
}
