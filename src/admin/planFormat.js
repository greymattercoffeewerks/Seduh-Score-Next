// How the Plan panel writes tiers, windows and states. Pure functions, nothing here touches the page. Times of a Per-event
// window are shown in Brunei time (Asia/Brunei, UTC+8), the zone the window is counted in (spec D-G15, D-G26); every
// other date in the console stays UTC (format.js).
const MISSING = '—';
const BRUNEI_TZ = 'Asia/Brunei';

const TIER_LABELS = Object.freeze({
  community: 'Community',
  per_event: 'Per-event',
  annual: 'Annual',
});
const SOURCE_LABELS = Object.freeze({
  manual: 'Given by you',
  default: 'Free plan, automatic',
  payment: 'Payment received',
});

// Plain names for the keys, so the console never asks the operator to read an id. A key this file does not know is shown
// by its id: a new key still appears, and a name is added here.
const KEY_NAMES = Object.freeze({
  cup_taster_participants: 'Participants per Cup Taster event',
  throwdown_participants: 'Competitors per Throwdown event',
  throwdown_redemption: 'Throwdown redemption round',
  throwdown_revival: 'Throwdown revival draw',
  throwdown_lucky_loser: 'Throwdown lucky loser draw',
  throwdown_latte_art: 'Throwdown latte art draw',
  throwdown_scoresheet: 'Throwdown scoresheet rounds',
  liga_participants: 'Brewers per Liga Seduh event',
  liga_devices: 'Liga Seduh brewing devices',
  btc_format: 'Barista Team Championship (BTC) events',
  cup_taster_report: 'Cup Taster report and CSV export',
  cup_taster_analytics: 'Cup Taster analytics',
  audience_branding: 'Own branding on audience screens',
  audience_branding_plus: 'Sponsor logos (Branding+)',
  results_archive_optional: 'Opting out of the public results archive',
  season_history: 'History across seasons',
  registration_page: 'Public registration page',
  guess_the_bean_create: 'Creating Guess the Bean sessions',
  results_only_hosting: 'Results-only hosting (organiser-reported placings)',
  events_open: 'One open event at a time',
  event_window_lock: 'Closing events after the Per-event window ends',
});
const FORMAT_NAMES = Object.freeze({
  cup_taster: 'Cup Taster',
  btc: 'BTC',
  throwdown: 'Throwdown',
});

export function keyName(key) {
  return typeof key === 'string' && Object.hasOwn(KEY_NAMES, key)
    ? KEY_NAMES[key]
    : String(key ?? MISSING);
}

export function formatName(format) {
  return typeof format === 'string' && Object.hasOwn(FORMAT_NAMES, format)
    ? FORMAT_NAMES[format]
    : String(format ?? MISSING);
}

// A key's note comes from the database seed, which cites the decisions behind it ("(D-G17)", "(G-B5, D-G15)"). Those codes
// mean nothing to the operator, so a bracket that holds one is dropped (a note is never edited in a migration once pushed).
export function keyNote(note) {
  return String(note ?? '')
    .replace(/\s*\([^()]*\b[DG]-[A-Z]?\d[^()]*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// What a plan lets an organisation do, in one sentence, so the tier name is never the only thing on screen.
const TIER_SUMMARIES = Object.freeze({
  community: 'Free. Up to 8 people per event and one open event at a time.',
  per_event: 'For one event per format. No people limit, and it runs for a five-day window.',
  annual: 'Everything, for the whole year.',
});

// The three plan cards on the Plans screen: one per tier, with how many organisations are on it. Rows without a known
// tier are left out of the three (they still show in the list below).
export const TIER_ORDER = Object.freeze(['community', 'per_event', 'annual']);

export function tierCounts(rows) {
  const counts = { community: 0, per_event: 0, annual: 0 };
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row?.tier === 'string' && Object.hasOwn(counts, row.tier)) counts[row.tier] += 1;
  }
  return counts;
}

export function tierSummary(tier) {
  return typeof tier === 'string' && Object.hasOwn(TIER_SUMMARIES, tier)
    ? TIER_SUMMARIES[tier]
    : '';
}

// The area a key belongs to, for grouping the list.
export const KEY_GROUPS = Object.freeze([
  'Limits',
  'Throwdown',
  'Reports and history',
  'Branding and pages',
  'Formats and tools',
  'Other',
]);
const KEY_GROUP_OF = Object.freeze({
  cup_taster_participants: 'Limits',
  throwdown_participants: 'Limits',
  liga_participants: 'Limits',
  events_open: 'Limits',
  event_window_lock: 'Limits',
  throwdown_redemption: 'Throwdown',
  throwdown_revival: 'Throwdown',
  throwdown_lucky_loser: 'Throwdown',
  throwdown_latte_art: 'Throwdown',
  throwdown_scoresheet: 'Throwdown',
  cup_taster_report: 'Reports and history',
  cup_taster_analytics: 'Reports and history',
  season_history: 'Reports and history',
  results_archive_optional: 'Reports and history',
  audience_branding: 'Branding and pages',
  audience_branding_plus: 'Branding and pages',
  registration_page: 'Branding and pages',
  btc_format: 'Formats and tools',
  guess_the_bean_create: 'Formats and tools',
  results_only_hosting: 'Formats and tools',
  liga_devices: 'Formats and tools',
});

export function keyGroup(key) {
  return typeof key === 'string' && Object.hasOwn(KEY_GROUP_OF, key) ? KEY_GROUP_OF[key] : 'Other';
}

export function tierLabel(tier) {
  return typeof tier === 'string' && Object.hasOwn(TIER_LABELS, tier)
    ? TIER_LABELS[tier]
    : String(tier ?? MISSING);
}

export function sourceLabel(source) {
  return typeof source === 'string' && Object.hasOwn(SOURCE_LABELS, source)
    ? SOURCE_LABELS[source]
    : String(source ?? MISSING);
}

function parts(value) {
  const date = new Date(value);
  if (value === null || value === undefined || value === '' || Number.isNaN(date.getTime()))
    return null;
  const found = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: BRUNEI_TZ,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  // some engines print midnight as 24
  return { ...found, hour: found.hour === '24' ? '00' : found.hour };
}

// "2026-12-08 00:00" in Brunei time, or an em dash.
export function bruneiDateTime(value) {
  const p = parts(value);
  return p ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}` : MISSING;
}

// "2026-12-08" in Brunei time, or an em dash.
export function bruneiDay(value) {
  const p = parts(value);
  return p ? `${p.year}-${p.month}-${p.day}` : MISSING;
}

// "2026-12-08 00:00 to 2026-12-13 00:00 Brunei time", or "from ... with no end".
export function windowText(grant) {
  if (!grant?.valid_until) return `from ${bruneiDateTime(grant?.valid_from)} Brunei time, no end`;
  return `${bruneiDateTime(grant.valid_from)} to ${bruneiDateTime(grant.valid_until)} Brunei time`;
}

// The five Brunei calendar days a start offset (-4 to 0, counted from the event date) gives, as two YYYY-MM-DD strings:
// "T-2 to T+2" for an event on the 10th and offset -2 is the 8th to the 12th. null for a date or offset that cannot be one.
export function windowDays(eventDate, offset) {
  if (typeof eventDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) return null;
  if (!Number.isInteger(offset) || offset < -4 || offset > 0) return null;
  const base = Date.parse(`${eventDate}T00:00:00Z`);
  if (Number.isNaN(base)) return null;
  const day = (n) => new Date(base + n * 86400000).toISOString().slice(0, 10);
  return { first: day(offset), last: day(offset + 4) };
}

// The label of an offset: -2 is "T-2 to T+2" (T is the competition date).
export function offsetLabel(offset) {
  const sign = (n) => (n === 0 ? 'T' : n > 0 ? `T+${n}` : `T${n}`);
  return `${sign(offset)} to ${sign(offset + 4)}`;
}

// The instant a window ends when it is "extended to the end of <YYYY-MM-DD>": 00:00 Brunei time on the next day, which
// is how the five-day windows end. null for anything that is not a date.
export function endOfBruneiDay(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const base = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(base)) return null;
  const next = new Date(base + 86400000).toISOString().slice(0, 10);
  return `${next}T00:00:00+08:00`;
}

// What state an event is in, in words: how it ended, or that it is still open.
export function eventStateText(event) {
  switch (event?.ended_via) {
    case 'organiser':
      return 'Finished by the organiser';
    case 'concluded':
      return 'Finished (the champion was declared)';
    case 'admin_release':
      return 'Released by an admin';
    default:
      return 'Open';
  }
}

// A Per-event window in words, for an event row.
export function eventWindowText(event) {
  if (!event?.has_window) return 'No Per-event plan';
  const ends = bruneiDateTime(event.window_ends_at);
  return event.window_ended
    ? `Per-event plan ended ${ends} Brunei time`
    : `Per-event plan ends ${ends} Brunei time`;
}

// The most an input can say: a short stable form of an id for a line of text ("granted by 3f2a91c0").
export function shortId(id) {
  return typeof id === 'string' && id.length >= 8 ? id.slice(0, 8) : MISSING;
}

// What a key needs and what it limits, in one line.
export function keyRuleText(key) {
  if (key?.kind === 'cap') {
    const caps = key.caps && typeof key.caps === 'object' ? key.caps : {};
    const rows = Object.keys(TIER_LABELS)
      .filter((tier) => Object.hasOwn(caps, tier))
      .map((tier) => `${tierLabel(tier)} ${caps[tier] === null ? 'no limit' : caps[tier]}`);
    return `Limit per plan: ${rows.join(', ')}`;
  }
  return key?.min_tier
    ? `Available on ${tierLabel(key.min_tier)} and above`
    : 'Available on every plan';
}
