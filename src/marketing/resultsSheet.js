// Printable results sheet for one published event — the page behind "Results sheet" on the public
// Results archive (/results/?sheet=<event id>). Built ONLY from the published row
// (core/publicResults.js's anon-safe read of `public_results`), never from live tables, so it is
// sanitised by construction: whatever the organiser chose to publish is all there is to print.
// "Save as PDF" is the browser's own print dialog against the paper layout in results.css, the same
// no-PDF-library approach as the organiser's report (core/export.js's header comment).
//
// `payload` is unvalidated jsonb read back from an anon-readable table, so every field is rebuilt
// from known keys and checked for type before it is shown — a row published by a future version, a
// hand-edited row or a malformed one degrades to a missing cell, never to a crash or to unexpected
// content on a page people print and put up. Everything is built with textContent (core/dom.js `el`),
// never innerHTML.
import { el, withSrExpansion } from '../core/dom.js';
import { formatDuration, formatDurationLong } from '../core/duration.js';
import {
  finiteNumber,
  highlightFactFor,
  organiserNoteFor,
  organiserNoteLine,
} from './resultsFacts.js';
import {
  findPublishedResultForEvent,
  organisedByName,
  publishedOrgName,
} from '../core/publicResults.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../core/timeout.js';
import { linkClaimedNames } from '../core/seduhDiscovery.js';
import { buildPublicFooter } from './publicFooter.js';
import { buildPublicHeader } from './publicHeader.js';
import { formatDate, formatLabel, scoreCell } from './resultsScreen.js';
import { COUNTRY_PAGES_PUBLIC, countryHubUrl } from '../core/countryPages.js';
import { buildQrBlock } from '../core/qrBlock.js';
import { resolveBrandAddress } from '../core/brandDoor.js';
import { normaliseBrand } from '../core/brandSlot.js';

const PUBLISHED_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

// `formatDate` (the archive's own) throws on a value that is not a real date, so the check comes
// first: a malformed `eventDate` is a missing date on the sheet, not a page that fails to build.
function formatEventDate(value) {
  const text = cleanText(value);
  if (!text || Number.isNaN(new Date(`${text}T00:00:00`).getTime())) return null;
  return formatDate(text);
}

function cleanStandingsEntry(entry) {
  const name = cleanText(entry?.name);
  if (!name) return null;
  return {
    place: finiteNumber(entry.place),
    name,
    cafe: cleanText(entry.cafe) || null,
    round: cleanText(entry.round) || null,
    correct: finiteNumber(entry.correct),
    total: finiteNumber(entry.total),
    timeSecs: finiteNumber(entry.timeSecs),
    // BTC only (a team's preliminary points and the two rounds that made them); absent for every other format.
    points: finiteNumber(entry.points),
    round1: finiteNumber(entry.round1),
    round2: finiteNumber(entry.round2),
  };
}

function cleanPodiumEntry(entry) {
  const name = cleanText(entry?.name);
  if (!name) return null;
  return {
    place: finiteNumber(entry.rank),
    name,
    cafe: cleanText(entry.cafe) || null,
    round: null,
    correct: finiteNumber(entry.correct),
    total: finiteNumber(entry.total),
    timeSecs: null,
  };
}

// A results-only payload (organiser-reported, never scored here) arrives in snake_case with its own `placings`. Rebuild it in
// the sheet's shape, field by field, so nothing else in the row is trusted. `format: 'results_only'` is the signal; the
// label the reader sees comes from the sheet, not from the payload.
const isResultsOnly = (event) =>
  event?.format === 'results_only' && event.source === 'organiser_reported';

// Only these payload keys reach the sheet for a results-only event: a hand-built payload cannot add a winning time, a note, a
// test banner or a "not listed" count (nothing was scored here).
const RESULTS_ONLY_KEYS = [
  'format',
  'source',
  'venue',
  'city',
  'placings',
  'org_name',
  'organiser_name',
  'org_logo_url',
  'org_logo_alt',
  'org_sponsors',
  'publishedAt',
  'eventId',
];

export function adaptResultsOnly(event) {
  if (!isResultsOnly(event)) return event;
  const adapted = Object.fromEntries(
    RESULTS_ONLY_KEYS.filter((key) => key in event).map((key) => [key, event[key]]),
  );
  return {
    ...adapted,
    // Idempotent: the mount adapts once and buildResultsSheet adapts again; the second pass must keep the first pass's name and date.
    eventName: event.event_name ?? event.eventName,
    eventDate: event.event_date ?? event.eventDate,
    competitors: null,
    rounds: null,
  };
}

function cleanPlacing(entry) {
  const name = cleanText(entry?.name);
  const place = finiteNumber(entry?.place);
  if (!name || place == null) return null;
  return {
    place,
    name,
    team: cleanText(entry.team) || null,
    country: cleanText(entry.country) || null,
  };
}

// Which table the sheet prints: the full standings when the organiser published them (the payload
// carries `standings` only in that case), otherwise the podium.
export function sheetContentFor(event) {
  if (isResultsOnly(event)) {
    const placings = Array.isArray(event.placings) ? event.placings : [];
    return { kind: 'placings', rows: placings.map(cleanPlacing).filter(Boolean) };
  }
  if (Array.isArray(event.standings) && event.standings.length > 0) {
    return { kind: 'standings', rows: event.standings.map(cleanStandingsEntry).filter(Boolean) };
  }
  return {
    kind: 'podium',
    rows: (Array.isArray(event.podium) ? event.podium : []).map(cleanPodiumEntry).filter(Boolean),
  };
}

function textCell(text) {
  return el('td', { text: text ?? '—' });
}

function scoreOrDash(row) {
  return row.correct != null && row.total != null
    ? el('td', { className: 'results-sheet-score' }, [scoreCell(row.correct, row.total)])
    : textCell('—');
}

function timeOrDash(row) {
  return row.timeSecs != null
    ? el('td', { className: 'results-sheet-time tabular-nums' }, [
        ...withSrExpansion(formatDuration(row.timeSecs), formatDurationLong(row.timeSecs)),
      ])
    : textCell('—');
}

// Score and time come before the round reached: on a phone the table scrolls sideways, and those two
// are what the sheet is for.
// Organiser-reported placings: place, competitor, team and country, as the organiser gave them. No score, time or round.
function buildPlacingsTable(rows, title) {
  return el('table', { className: 'results-sheet-table' }, [
    el('caption', { className: 'sr-only', text: `Placings — ${title}` }),
    el('thead', {}, [
      el(
        'tr',
        {},
        ['Place', 'Competitor', 'Team', 'Country'].map((label) =>
          el('th', { attrs: { scope: 'col' }, text: label }),
        ),
      ),
    ]),
    el(
      'tbody',
      {},
      rows.map((row) =>
        el('tr', {}, [
          el('td', { className: 'results-sheet-place tabular-nums', text: row.place }),
          el('td', { className: 'results-sheet-name', text: row.name }),
          textCell(row.team),
          textCell(row.country),
        ]),
      ),
    ),
  ]);
}

function buildTable({ kind, rows }, title, { scored = true, btc = false, liga = false } = {}) {
  if (kind === 'placings') return buildPlacingsTable(rows, title);
  if (btc) return buildBtcTable({ kind, rows }, title);
  if (liga) return buildLigaTable({ kind, rows }, title);
  const standings = kind === 'standings';
  // A knockout format (Throwdown) publishes no score or time, so it prints no such columns; every other format keeps
  // them (a row without a value shows a dash, as it always has).
  const hasScore = scored;
  const hasTime = standings && scored;
  const columns = [
    'Place',
    'Competitor',
    'Café',
    ...(hasScore ? ['Score'] : []),
    ...(hasTime ? ['Time'] : []),
    ...(standings ? ['Reached'] : []),
  ];
  return el('table', { className: 'results-sheet-table' }, [
    el('caption', {
      className: 'sr-only',
      text: `${standings ? 'Full standings' : 'Podium'} — ${title}`,
    }),
    el('thead', {}, [
      el(
        'tr',
        {},
        columns.map((label) => el('th', { attrs: { scope: 'col' }, text: label })),
      ),
    ]),
    el(
      'tbody',
      {},
      rows.map((row) =>
        el('tr', {}, [
          el('td', { className: 'results-sheet-place tabular-nums', text: row.place ?? '—' }),
          el('td', {
            className: 'results-sheet-name',
            text: row.name,
            attrs: { 'data-profile-name': row.name, 'data-profile-cafe': row.cafe ?? '' },
          }),
          textCell(row.cafe),
          ...(hasScore ? [scoreOrDash(row)] : []),
          ...(hasTime ? [timeOrDash(row)] : []),
          ...(standings ? [textCell(row.round)] : []),
        ]),
      ),
    ),
  ]);
}

// Liga Seduh prints people with their league points: no score out of a total, no time, no round reached (the Final decides
// 1st to 3rd and the league table places everyone else, so a "reached" column would say nothing).
function buildLigaTable({ kind, rows }, title) {
  const standings = kind === 'standings';
  const columns = ['Place', 'Competitor', 'Café', ...(standings ? ['Points'] : [])];
  return el('table', { className: 'results-sheet-table' }, [
    el('caption', {
      className: 'sr-only',
      text: `${standings ? 'Full standings' : 'Podium'} — ${title}`,
    }),
    el('thead', {}, [
      el(
        'tr',
        {},
        columns.map((label) => el('th', { attrs: { scope: 'col' }, text: label })),
      ),
    ]),
    el(
      'tbody',
      {},
      rows.map((row) =>
        el('tr', {}, [
          el('td', { className: 'results-sheet-place tabular-nums', text: row.place ?? '—' }),
          el('td', {
            className: 'results-sheet-name',
            text: row.name,
            attrs: { 'data-profile-name': row.name, 'data-profile-cafe': row.cafe ?? '' },
          }),
          textCell(row.cafe),
          ...(standings
            ? [
                el('td', {
                  className: 'tabular-nums',
                  text: finiteNumber(row.points) == null ? '—' : String(row.points),
                }),
              ]
            : []),
        ]),
      ),
    ),
  ]);
}

// BTC prints teams, not people: a team, its country, its preliminary points and combined time, and how far it got.
// No score out of a total, and no profile link (a team is not a person).
function buildBtcTable({ kind, rows }, title) {
  const standings = kind === 'standings';
  const columns = ['Place', 'Team', 'Country', ...(standings ? ['Points', 'Time', 'Reached'] : [])];
  return el('table', { className: 'results-sheet-table' }, [
    el('caption', {
      className: 'sr-only',
      text: `${standings ? 'Full standings' : 'Podium'} — ${title}`,
    }),
    el('thead', {}, [
      el(
        'tr',
        {},
        columns.map((label) => el('th', { attrs: { scope: 'col' }, text: label })),
      ),
    ]),
    el(
      'tbody',
      {},
      rows.map((row) =>
        el('tr', {}, [
          el('td', { className: 'results-sheet-place tabular-nums', text: row.place ?? '—' }),
          el('td', { className: 'results-sheet-name', text: row.name }),
          textCell(row.cafe),
          ...(standings
            ? [
                el('td', {
                  className: 'results-sheet-score tabular-nums',
                  text: row.points ?? '—',
                }),
                timeOrDash(row),
                textCell(row.round),
              ]
            : []),
        ]),
      ),
    ),
  ]);
}

// The "scroll sideways" cue is shown only while the table really does overflow its region — a long
// list on a phone, or a long name at any width — and is hidden when it fits (a podium on a phone, a
// wide screen). Measured, not guessed from the screen width, so it is never wrong in either direction.
export function syncScrollHint(sheet) {
  const wrap = sheet.querySelector('.results-sheet-table-wrap');
  const hint = sheet.querySelector('.results-sheet-scroll-hint');
  if (!wrap || !hint) return;
  if (wrap.scrollWidth > wrap.clientWidth + 1) hint.setAttribute('data-active', 'true');
  else hint.removeAttribute('data-active');
}

function formatPublished(publishedAt) {
  if (typeof publishedAt !== 'string') return null;
  const date = new Date(publishedAt);
  return Number.isNaN(date.getTime()) ? null : PUBLISHED_FORMAT.format(date);
}

// The organiser's logo and the event's sponsors, as the database stamped them into the published row (org_logo_url,
// org_logo_alt, org_sponsors; they are a copy as of publishing, and a row published before they existed has none).
// Untrusted like the rest of the payload: the addresses are resolved only from the bucket's own relative form and the
// same cleaning as every other brand is applied, so anything else is simply not drawn (BRANDING-SPEC D-BR11).
const BUCKET_ADDRESS =
  /^\/storage\/v1\/object\/public\/branding\/[0-9a-f-]{36}\/[0-9a-f]{64}\.(png|jpg|webp)$/;
const stampedAddress = (value, client) =>
  typeof value === 'string' && BUCKET_ADDRESS.test(value)
    ? resolveBrandAddress(value, client)
    : null;

export function sheetBrandingFor(event, client) {
  const sponsors = Array.isArray(event?.org_sponsors)
    ? event.org_sponsors.map((sponsor) => ({
        name: sponsor?.name,
        logoUrl: stampedAddress(sponsor?.logo_url, client),
      }))
    : null;
  const brand = normaliseBrand({
    displayName: publishedOrgName(event) ?? 'Organiser', // the name only lets the brand through; the sheet never prints it from here
    logoUrl: stampedAddress(event?.org_logo_url, client),
    logoAlt: event?.org_logo_alt,
    sponsors,
  });
  return {
    logoUrl: brand?.logoUrl ?? null,
    logoAlt: brand?.logoAlt ?? null,
    sponsors: brand?.sponsors ?? [],
  };
}

// A logo that will not load takes itself out, so a slow or missing picture never leaves a hole on a printed page.
function organiserLogo(branding) {
  if (!branding.logoUrl) return null;
  const image = el('img', {
    className: 'results-sheet-org-logo',
    attrs: {
      src: branding.logoUrl,
      alt: branding.logoAlt || '', // the organiser's name is printed beside it ("Organised by"), so a logo with no description stays silent
      decoding: 'async',
      referrerpolicy: 'no-referrer',
    },
  });
  image.addEventListener('error', () => image.remove());
  return image;
}

// The sponsors, each on its own white plate (a logo is drawn for a light ground; the sheet is white anyway). A logo
// that fails shows the sponsor's name, so no sponsor goes missing from a sheet people print.
function sponsorsFooter(branding) {
  if (branding.sponsors.length === 0) return null;
  const tiles = branding.sponsors.map((sponsor) => {
    const image = el('img', {
      className: 'results-sheet-sponsor-logo',
      attrs: {
        src: sponsor.logoUrl,
        alt: sponsor.name,
        decoding: 'async',
        referrerpolicy: 'no-referrer',
      },
    });
    const tile = el('li', { className: 'results-sheet-sponsor' }, [image]);
    image.addEventListener('error', () => {
      tile.replaceChildren(
        el('span', { className: 'results-sheet-sponsor-name', text: sponsor.name }),
      );
    });
    return tile;
  });
  return el('section', { className: 'results-sheet-sponsors' }, [
    el('h2', { className: 'results-sheet-sponsors-title', text: 'Our sponsors' }),
    el('ul', { className: 'results-sheet-sponsor-list' }, tiles),
  ]);
}

function btcThirdPlaceNote(event) {
  if (event.semifinalRanked === true) {
    return 'The final decides 1st and 2nd. The higher semi-final score earns 3rd among the losing teams. Tied teams share 3rd. ';
  }
  if (event.semifinalRanked === false)
    return 'The final decides 1st and 2nd. The semi-final losers share 3rd. ';
  return 'The final decides 1st and 2nd, and the 3rd place match decides 3rd and 4th. ';
}

// `countryPagesPublic` is for tests; production reads the one switch (core/countryPages.js, spec CP4).
export function buildResultsSheet(
  event,
  { countryPagesPublic = COUNTRY_PAGES_PUBLIC, client } = {},
) {
  event = adaptResultsOnly(event);
  const content = sheetContentFor(event);
  const title = cleanText(event.eventName) || 'Results';
  const organiser = organisedByName(event);
  const branding = sheetBrandingFor(event, client);
  const meta = [
    formatEventDate(event.eventDate),
    cleanText(event.venue) || null,
    cleanText(event.city) || null,
    organiser ? `Organised by ${organiser}` : null,
  ].filter(Boolean);

  const facts = [];
  const competitors = finiteNumber(event.competitors);
  const rounds = finiteNumber(event.rounds);
  const highlight = highlightFactFor(event);
  const note = organiserNoteFor(event);
  if (competitors != null) {
    facts.push(
      el('li', {}, [
        el('b', { text: String(competitors) }),
        document.createTextNode(event.format === 'btc' ? ' teams' : ' competitors'),
      ]),
    );
  }
  if (rounds != null) {
    facts.push(
      el('li', {}, [el('b', { text: String(rounds) }), document.createTextNode(' rounds')]),
    );
  }
  if (highlight) {
    facts.push(
      el('li', {}, [
        el('b', { className: 'tabular-nums' }, [
          ...withSrExpansion(highlight.value, highlight.speakAs),
        ]),
        document.createTextNode(` ${highlight.label}`),
      ]),
    );
  }

  const published = formatPublished(event.publishedAt);
  const testPreview = event.isTestPreview === true;
  return el(
    'article',
    { className: `results-sheet-paper${testPreview ? ' results-sheet-test' : ''}` },
    [
      // A preview of a TEST event (organiser-only, never published): marked so it cannot pass for a real result (D9).
      testPreview
        ? el('p', {
            className: 'results-sheet-test-banner',
            text: 'Test data — not real results. Do not print or share as a result.',
          })
        : null,
      organiserLogo(branding),
      el('p', {
        className: 'results-sheet-kicker',
        text: isResultsOnly(event)
          ? 'Seduh Score · Organiser-reported results'
          : `Seduh Score · ${formatLabel(event.format)} results`,
      }),
      el('h1', { className: 'results-sheet-title', text: title, attrs: { tabindex: '-1' } }),
      meta.length > 0 ? el('p', { className: 'results-sheet-meta', text: meta.join(' · ') }) : null,
      facts.length > 0 ? el('ul', { className: 'results-sheet-facts' }, facts) : null,
      content.rows.length > 0
        ? el(
            'div',
            {
              className: 'results-sheet-table-wrap',
              attrs: {
                tabindex: '0',
                role: 'region',
                'aria-label': `${title} — ${
                  content.kind === 'standings'
                    ? 'full standings'
                    : content.kind === 'placings'
                      ? 'placings'
                      : 'podium'
                }, scrollable table`,
              },
            },
            [
              buildTable(content, title, {
                scored: event.format !== 'throwdown',
                btc: event.format === 'btc',
                liga: event.format === 'liga_seduh',
              }),
            ],
          )
        : el('p', {
            className: 'results-sheet-note',
            text:
              event.listing === 'named_only'
                ? 'Only the event name is listed; no results are published.'
                : 'No placings were published for this event.',
          }),
      // Sighted phone users only: the region above is already announced as scrollable to a screen reader.
      content.rows.length > 0
        ? el('p', {
            className: 'results-sheet-scroll-hint',
            text: 'Scroll sideways to see every column →',
            attrs: { 'aria-hidden': 'true' },
          })
        : null,
      // The field entered and the rows printed can differ (someone withdrew, or never scored): say so,
      // so the gap is explained on the page rather than looking like a missing result.
      content.kind === 'standings' && finiteNumber(event.notListed) > 0
        ? el('p', {
            className: 'results-sheet-note',
            text:
              `${event.notListed} ${event.notListed === 1 ? 'competitor is' : 'competitors are'} not ` +
              'listed — they withdrew or did not take part.',
          })
        : null,
      content.rows.length === 0
        ? null
        : el('p', {
            className: 'results-sheet-note',
            text: isResultsOnly(event)
              ? 'Organiser-reported: these placings were provided by the organiser and were not scored on Seduh Score. ' +
                'Places are as the organiser gave them; equal places are ties.'
              : event.format === 'btc'
                ? btcThirdPlaceNote(event) +
                  (event.quarterfinalRanked === true
                    ? 'Teams in places 5 to 8 are ranked by quarter-final score, highest first. Equal scores share a place. '
                    : 'The quarter-final teams share 5th. ') +
                  'Other teams follow in preliminary order. Points and time are from the two preliminary rounds. ' +
                  'The shortest combined time breaks ties at the cut.'
                : event.format === 'liga_seduh'
                  ? 'The Final decides 1st to 3rd. Other places follow the league table: points from every round, then first places, then votes. ' +
                    'Brewers on equal points, first places and votes share a place.'
                  : event.format === 'throwdown'
                    ? 'Placings follow the round each competitor reached in the knockout. Competitors knocked ' +
                      'out in the same round share a place; two semi-final losers share 3rd when there was no ' +
                      '3rd place match.'
                    : 'Placings follow how far each competitor advanced and their result in the last round they ' +
                      'reached. Score is correct answers out of the sets scored in that round' +
                      (content.kind === 'standings' ? '; time is their total time in it.' : '.'),
          }),
      note ? el('p', { className: 'results-sheet-note', text: organiserNoteLine(event) }) : null,
      el('p', {
        className: 'results-sheet-note results-sheet-published',
        text:
          `${published ? `Published ${published} · ` : ''}seduhscore.com/results — how results are ` +
          'recorded and corrected is described on that page.',
      }),
      sponsorsFooter(branding),
      // BTC only: a QR code to every country's record. Off with the country pages (CP4); nothing is printed then.
      countryPagesPublic && event.format === 'btc'
        ? buildQrBlock({ url: countryHubUrl(), caption: 'Every country’s record' })
        : null,
    ].filter(Boolean),
  );
}

// The loading, error and not-available states each get a heading (so the page is never headless) and
// return it, so the caller can move focus there once the state is on screen.
function statusSection(message, { onRetry = null } = {}) {
  const heading = el('h1', {
    className: 'results-sheet-status-title',
    text: 'Results sheet',
    attrs: { tabindex: '-1' },
  });
  const section = el('section', { className: 'results-sheet-status' }, [
    heading,
    el('p', { text: message }),
    ...(onRetry
      ? [
          (() => {
            const retry = el('button', {
              className: 'results-sheet-button action action-primary',
              text: 'Try again',
              attrs: { type: 'button' },
            });
            retry.addEventListener('click', onRetry);
            return retry;
          })(),
        ]
      : []),
    el('p', {}, [
      el('a', {
        className: 'results-sheet-back',
        text: '← All results',
        attrs: { href: '/results/' },
      }),
    ]),
  ]);
  return { nodes: [section], focus: heading };
}

export async function mountResultsSheet(
  root,
  { eventId, client, previewPayload = null, previewMissing = false } = {},
) {
  let currentSheet = null;
  // The header, footer and live region are built once and stay put: only the content between them is
  // swapped as the page moves from loading to a sheet or an error. A live region that is itself
  // replaced is not reliably announced; this one keeps its place and only its text changes.
  const content = el('div', { className: 'results-sheet-content' });
  const announcer = el('p', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  root.replaceChildren(
    el(
      'main',
      { className: 'results-page results-sheet-page', attrs: { 'data-surface': 'stage' } },
      [
        buildPublicHeader({ active: 'results' }),
        announcer,
        content,
        buildPublicFooter({ companionHref: '/', companionText: 'Back to Seduh Score →' }),
      ],
    ),
  );
  // Until a sheet is shown the page keeps a neutral title; the printed header and the default file name
  // for "Save as PDF" both come from the page title, so a sheet names the page after its event.
  document.title = 'Results sheet — Seduh Score';

  function show({ nodes, focus = null }, announcement) {
    content.replaceChildren(...nodes);
    announcer.textContent = announcement;
    focus?.focus();
  }

  // `refocus` is for a retry: the button that was pressed is replaced by the loading state, so focus
  // goes to its heading instead of falling back to the page.
  async function load(refocus = false) {
    const loadingHeading = el('h1', {
      className: 'results-sheet-status-title',
      text: 'Results sheet',
      attrs: { tabindex: '-1' },
    });
    show(
      {
        nodes: [
          el('section', { className: 'results-sheet-status' }, [
            loadingHeading,
            el('p', { text: 'Loading the results sheet…' }),
          ]),
        ],
        focus: refocus ? loadingHeading : null,
      },
      'Loading the results sheet…',
    );

    // One event's own row, asked for by its id (the sheet used to download every published payload to
    // show one, which grows with every organisation that publishes).
    if (previewMissing) {
      const gone = 'This preview has expired. Open it again from the event dashboard.';
      show(statusSection(gone), gone);
      return;
    }
    let row;
    try {
      row = previewPayload
        ? { payload: previewPayload, published_at: null, event_id: eventId }
        : await raceTimeout(findPublishedResultForEvent(eventId, client), DEFAULT_LOAD_TIMEOUT_MS);
    } catch (err) {
      // An id that is not even a uuid (a mistyped or truncated link) is "no such sheet", not a fault worth
      // retrying: the database says so with this code when asked for it.
      if (err?.code === '22P02') {
        const missing = 'This results sheet is not available — it may have been unpublished.';
        show(statusSection(missing), missing);
        return;
      }
      const message = err.timedOut
        ? 'This is taking longer than expected — check your connection and try again.'
        : 'Something went wrong loading the results sheet — please try again.';
      show(statusSection(message, { onRetry: () => load(true) }), message);
      return;
    }

    if (!row) {
      const message = 'This results sheet is not available — it may have been unpublished.';
      show(statusSection(message), message);
      return;
    }

    const event = { ...row.payload, publishedAt: row.published_at, eventId: row.event_id };
    const sheetEvent = adaptResultsOnly(event);
    const sheet = buildResultsSheet(sheetEvent, { client });
    document.title = `${cleanText(sheetEvent.eventName) || 'Results'} — Results`;

    const printButton = el('button', {
      className: 'results-sheet-button action action-primary',
      text: 'Print / Save as PDF',
      attrs: { type: 'button' },
    });
    printButton.addEventListener('click', () => window.print());

    show(
      {
        nodes: [
          el('section', { className: 'results-sheet-toolbar' }, [
            el('a', {
              className: 'results-sheet-back',
              text: '← All results',
              attrs: { href: '/results/' },
            }),
            el('p', {
              className: 'results-sheet-help',
              text:
                'This is the printable results sheet. Use the button to open your print window, then ' +
                'choose “Save as PDF” as the destination. On an iPhone or iPad, pinch out on the print ' +
                'preview, then tap Share to save it as a PDF.',
            }),
            printButton,
          ]),
          sheet,
        ],
        focus: sheet.querySelector('h1'),
      },
      `Results sheet for ${cleanText(sheetEvent.eventName) || 'this event'} is ready.`,
    );
    currentSheet = sheet;
    // Claimed competitors' names become links only while discovery is open (database switch); never awaited.
    void linkClaimedNames(sheet, event.eventId, client);
    syncScrollHint(sheet);
    // Web fonts change the table's width once they load.
    document.fonts?.ready?.then(() => currentSheet === sheet && syncScrollHint(sheet));
  }

  // One listener for the life of the page: the cue follows whichever sheet is showing.
  window.addEventListener('resize', () => currentSheet && syncScrollHint(currentSheet));

  await load();
}
