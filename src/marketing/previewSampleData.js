// The made-up rows a branch preview shows (previewSamples.js decides when). Loaded on demand, never in a public build.
// Read-only: it answers the public pages' own reads and nothing else. Every name here is invented.
import { el } from '../core/dom.js';
import './previewSamples.css';

const person = (name, cafe, correct) => ({
  name,
  cafe,
  ...(correct !== undefined && { correct, total: 8 }),
});

const event = (id, format, eventName, eventDate, city, podium, extra = {}) => ({
  event_id: id,
  published_at: `${eventDate}T12:00:00Z`,
  payload: {
    format,
    eventName,
    eventDate,
    city,
    org_name: 'Sample Coffee Club',
    competitors: 16,
    rounds: 4,
    // eslint-disable-next-line seduh-next/no-derived-storage -- a published payload carries its podium places
    podium: podium.map((entry, i) => ({ rank: i + 1, ...entry })),
    ...extra,
  },
});

const BSB = 'Bandar Seri Begawan';
// Newest first, as the archive reads them.
export const SAMPLE_RESULTS = Object.freeze([
  event(
    '00000000-0000-4000-8000-000000000001',
    'throwdown',
    'Sample Throwdown Night',
    '2026-11-28',
    BSB,
    [person('Aina', 'Kopi Kaki'), person('Rizal', 'Table Nine'), person('Nur', 'First Light')],
  ),
  event(
    '00000000-0000-4000-8000-000000000002',
    'cup_taster',
    'Sample Cup Taster Open',
    '2026-10-31',
    BSB,
    [
      person('Iqbal', 'Roast Rangers', 7),
      person('Dewi', 'Harbour Coffee', 6),
      person('Hana', 'Kopi Kaki', 6),
    ],
    { winningTimeSecs: 312 },
  ),
  event(
    '00000000-0000-4000-8000-000000000003',
    'cup_taster',
    'Sample Riverside Cup',
    '2026-09-12',
    'Miri',
    [
      person('Faiz', 'Riverside', 8),
      person('Mei', 'Table Nine', 7),
      person('Omar', 'First Light', 5),
    ],
  ),
  event(
    '00000000-0000-4000-8000-000000000004',
    'throwdown',
    'Sample Market Day Throwdown',
    '2026-08-15',
    BSB,
    [person('Dewi', 'Harbour Coffee'), person('Aina', 'Kopi Kaki'), person('Faiz', 'Riverside')],
  ),
  event(
    '00000000-0000-4000-8000-000000000005',
    'cup_taster',
    'Sample First Light Cup',
    '2026-07-04',
    'Kuching',
    [
      person('Mei', 'Table Nine', 6),
      person('Iqbal', 'Roast Rangers', 6),
      person('Nur', 'First Light', 4),
    ],
  ),
]);

const HANDLE = 'sample';
const entry = (competition_name, kind, year, placement = null) => ({
  competition_name,
  kind,
  year,
  placement,
  location: BSB,
});

const PROFILE = {
  has_profile: true,
  handle: HANDLE,
  identity: {
    display_name: 'Aina Sample',
    country_code: 'BN',
    founding_number: null,
    claimed_on: '2026-11-20',
    photo_url: null,
  },
  recorded_results: [],
  knockout_record: { won: 0, lost: 0, opponents: [] },
  organiser_records: [],
  self_reported: [
    entry('Sample Latte Art Open', 'competed', 2023, 1),
    entry('Sample Brewers Night', 'competed', 2024, 2),
    entry('Sample Cupping', 'competed', 2024),
    entry('Sample Throwdown Night', 'competed', 2025, 3),
    entry('Sample City Cup', 'competed', 2026, 5),
    entry('Sample Barista Day', 'judged', 2025),
    entry('Sample Community Cup', 'organised', 2026),
  ],
  judging_roles: [],
  cafe_affiliations: [{ name: 'Kopi Kaki', role: 'Barista', status: 'self_reported' }],
};

const ANSWERS = {
  public_live_now: [],
  seduh_discovery_open: true,
  seduh_discovery_countries: { open: true, countries: [{ code: 'BN', people: 1 }] },
  seduh_discovery_search: {
    open: true,
    more: false,
    results: [{ handle: HANDLE, display_name: 'Aina Sample', country_code: 'BN', photo_url: null }],
  },
  public_seduh_profile: PROFILE,
};

const refused = { data: null, error: new Error('Not available in a preview') };

export function createSampleClient() {
  return {
    async rpc(name) {
      return Object.hasOwn(ANSWERS, name) ? { data: ANSWERS[name], error: null } : refused;
    },
    from(table) {
      let rows = table === 'public_results' ? SAMPLE_RESULTS : null;
      const answer = (data) => (rows ? { data, error: null } : refused);
      const query = {
        select: () => query,
        order: () => query,
        eq(column, value) {
          rows = rows?.filter((row) => row[column] === value) ?? null;
          return query;
        },
        limit(n) {
          rows = rows?.slice(0, n) ?? null;
          return query;
        },
        maybeSingle: async () => answer(rows?.[0] ?? null),
        then: (resolve, reject) => Promise.resolve(answer(rows)).then(resolve, reject),
      };
      return query;
    },
  };
}

export function showSampleNote() {
  document.body.prepend(
    el('p', {
      className: 'preview-samples-note',
      text: 'Preview: sample names and results',
      attrs: { role: 'note' },
    }),
  );
}
