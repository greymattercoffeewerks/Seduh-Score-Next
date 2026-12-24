// Public Results archive — a highlights/testimonial-style page showcasing
// published competition results. Reads real data via
// core/publicResults.js's listPublishedResults() (anon-safe), populated by
// an organiser's explicit "Publish to results archive" action
// (src/formats/cup-taster/reportScreen.js's "Public results" card). Linked from the public header
// and the landing nav since 2026-10-05, once a real event was published; still `noindex`
// (results/index.html). Each event also links to its printable results sheet (resultsSheet.js,
// /results/?sheet=<event id>).
import { el, withSrExpansion } from '../core/dom.js';
import { revealOnScroll } from '../core/scrollReveal.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../core/timeout.js';
import { linkClaimedNames } from '../core/seduhDiscovery.js';
import { listPublishedResults, publishedOrgName } from '../core/publicResults.js';
import { buildPageHeroRings } from '../core/pageHeroRings.js';
import { buildTableSearch } from '../core/tableSearch.js';
import { buildStripScroller } from '../core/stripScroller.js';
import { buildPublicFooter } from './publicFooter.js';
import { buildPublicHeader } from './publicHeader.js';
import { buildScoringRecord } from './scoringRecord.js';
import { buildCountryChip } from '../core/countryChip.js';
import { buildResultsShareControl } from './resultsShare.js';
import { highlightFactFor, organiserNoteFor, organiserNoteLine } from './resultsFacts.js';

const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});
const SHORT_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short' });

// core/publicResults.js's own header comment treats `payload` as opaque —
// "any future format's organiser screen publishes the same way, and the
// public archive page reads every format's rows through the same anon-safe
// select." This page previously hardcoded the literal string "Cup Taster"
// in two places with no way to render anything else once a second format
// starts publishing too — found in review (module-boundary-checker).
// `event.format` is now threaded through the payload itself
// (resultsPublishing.js), so this page renders the right label per row
// instead of assuming one format forever. Known formats named the same way
// tourScreen.js's own copy already names them; an unrecognized value still
// renders something readable rather than a raw snake_case string or a
// crash.
const FORMAT_LABELS = {
  cup_taster: 'Cup Taster',
  throwdown: 'Throwdown',
  liga_seduh: 'Liga Seduh',
  // A real bug, not just a naming nit: btc_tables.sql's own events row and every BTC
  // fixture/seed in this codebase use format = 'btc' (BBTC is the Brunei-specific
  // INSTANCE of the format, not the format's own name — see src/formats/btc/CLAUDE.md).
  // This key used to read 'bbtc', which no real BTC event's format column has ever
  // matched — a published BTC result would have silently fallen through to the generic
  // snake_case-to-title-case fallback below ("Btc") instead of showing this label.
  btc: 'BTC',
};

export function formatLabel(format) {
  // `payload` is unvalidated jsonb read back from an anon-readable table
  // (this migration's own comment: "never re-derives or validates the
  // payload's own internal shape") — a row published before `format` was
  // added to the payload, or any other malformed row, shouldn't crash the
  // whole page. Same "honest no data" fallback discipline this codebase
  // already applies elsewhere (analytics.js's own avgCorrect handling).
  if (!format) return 'Competition';
  return (
    FORMAT_LABELS[format] ??
    format.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
  );
}

// Text stays mixed-case here — the visible all-caps rendering comes from
// CSS text-transform (.results-latest-meta, .results-table th, etc.), same
// convention as tourScreen.js/tour.css's own kickers/labels, not baked into
// the string.
export function formatDate(isoDate) {
  return DATE_FORMAT.format(new Date(`${isoDate}T00:00:00`));
}

function formatShortDate(isoDate) {
  return SHORT_DATE_FORMAT.format(new Date(isoDate));
}

// The same visible-plus-hidden-expansion pairing this codebase already uses
// for every other ambiguous colon-separated numeral (core/duration.js's own
// header comment, viewerBody.js's precedent) — a competition "score" of
// "7/8" reads unambiguously, but this project treats that discipline as
// something every new surface inherits, not something re-litigated per page.
export function scoreCell(correct, total) {
  // A knockout format (Throwdown) publishes no score: a dash, never "undefined/undefined".
  if (!Number.isFinite(correct) || !Number.isFinite(total)) {
    return el('span', { className: 'results-score tabular-nums', text: '—' });
  }
  return el('span', { className: 'results-score tabular-nums' }, [
    document.createTextNode(`${correct}/${total}`),
    el('span', { className: 'sr-only', text: `${correct} correct out of ${total}` }),
  ]);
}

function buildHero(stats) {
  return el(
    'section',
    {
      className: 'results-hero page-hero page-hero-compact',
      attrs: { 'aria-labelledby': 'results-title' },
    },
    [
      el('div', { className: 'page-hero-grid', attrs: { 'aria-hidden': 'true' } }),
      buildPageHeroRings(),
      el('p', { className: 'page-hero-kicker', text: 'Seduh Score / Community archive' }),
      el('h1', { id: 'results-title' }, [
        document.createTextNode('Every table tells a '),
        el('span', { text: 'story.' }),
      ]),
      el('p', {
        className: 'page-hero-intro',
        text:
          'A living record of competition days run with Seduh Score — celebrating the ' +
          'people, places, and performances behind the results.',
      }),
      el('div', { className: 'results-stats' }, [
        el('div', { className: 'results-stat' }, [
          el('b', { className: 'tabular-nums', text: String(stats.events) }),
          el('p', { text: 'published events' }),
        ]),
        el('div', { className: 'results-stat' }, [
          el('b', { className: 'tabular-nums', text: String(stats.results) }),
          el('p', { text: 'competitor results' }),
        ]),
        el('div', { className: 'results-stat' }, [
          el('b', { className: 'tabular-nums', text: String(stats.cities) }),
          el('p', { text: 'cities represented' }),
        ]),
      ]),
    ],
  );
}

function podiumRow(entry, chipFor) {
  return el('li', { className: 'results-podium-row' }, [
    el('span', {
      className: 'results-podium-rank tabular-nums',
      text: String(entry.rank).padStart(2, '0'),
    }),
    el(
      'div',
      { className: 'results-podium-who' },
      [
        // data-profile-*: lets core/seduhDiscovery.js link a CLAIMED, public competitor (only while discovery is open).
        el('span', {
          className: 'results-podium-name',
          text: entry.name,
          attrs: { 'data-profile-name': entry.name, 'data-profile-cafe': entry.cafe ?? '' },
        }),
        // `cafe` is optional — resultsPublishing.js's own payload falls back
        // to null when the podium finisher's own entry has none on record.
        // Filtered out here, not passed through as null — core/dom.js's
        // el() appends every array entry as-is, and appendChild(null)
        // throws.
        entry.cafe ? el('span', { className: 'results-podium-venue', text: entry.cafe }) : null,
        // A team's country (a BTC row; today's published payloads carry none, so this draws nothing). The chip is
        // null while the country pages are not public (core/countryPages.js).
        chipFor(entry.country),
      ].filter(Boolean),
    ),
    scoreCell(entry.correct, entry.total),
  ]);
}

// Every published event has a printable sheet (resultsSheet.js): the podium by default, the full
// standings when the organiser published them. The sheet is a page of its own, so this is a plain
// link; "Save as PDF" happens in the print dialog it opens. `withName` is for places where the link
// stands apart from its event (the archive list), so each one says which event it is for.
function buildSheetLink(event, { withName = false } = {}) {
  return el('p', { className: 'results-sheet-link-row' }, [
    el(
      'a',
      {
        className: 'results-sheet-link',
        attrs: { href: `/results/?sheet=${encodeURIComponent(event.eventId)}` },
      },
      withName
        ? [document.createTextNode(`Results sheet — ${event.eventName} (print or save as PDF)`)]
        : [
            document.createTextNode('Results sheet — print or save as PDF'),
            el('span', { className: 'sr-only', text: ` for ${event.eventName}` }),
          ],
    ),
  ]);
}

function buildLatestResult(event, client, chipFor) {
  const highlight = highlightFactFor(event);
  const note = organiserNoteFor(event);
  // eventDate is nullable (resultsPublishing.js's own payload falls back to
  // null when the event has none recorded) — formatDate() itself throws on
  // null (Intl.DateTimeFormat.format rejects an Invalid Date), so it's only
  // ever called once known non-null, matching the `event.city ?? '—'`
  // guard archiveRow already applies to its own optional field. Found in
  // review (code-reviewer): an earlier version called formatDate()
  // unconditionally here, crashing the whole page for any event published
  // without a date.
  const organiser = publishedOrgName(event);
  const metaParts = [
    event.eventDate ? formatDate(event.eventDate) : null,
    event.city,
    organiser ? `Organised by ${organiser}` : null,
  ].filter(Boolean);
  return el(
    'section',
    { className: 'results-latest', attrs: { 'aria-labelledby': 'latest-title' } },
    [
      el('div', { className: 'results-latest-heading' }, [
        el('p', { className: 'results-kicker', text: 'Latest result' }),
        el('h2', { id: 'latest-title', text: event.eventName }),
        el('span', { className: 'results-latest-meta', text: metaParts.join(' · ') }),
      ]),
      el('div', { className: 'results-latest-card panel brk' }, [
        el(
          'div',
          { className: 'results-latest-summary' },
          [
            el('p', { className: 'results-eyebrow', text: formatLabel(event.format) }),
            el(
              'ul',
              { className: 'results-fact-list' },
              [
                el('li', {}, [
                  el('b', { className: 'tabular-nums', text: String(event.competitors) }),
                  document.createTextNode(' competitors'),
                ]),
                el('li', {}, [
                  el('b', { className: 'tabular-nums', text: String(event.rounds) }),
                  document.createTextNode(' rounds'),
                ]),
                highlight
                  ? el('li', {}, [
                      el('span', { className: 'tabular-nums' }, [
                        ...withSrExpansion(highlight.value, highlight.speakAs),
                      ]),
                      document.createTextNode(` ${highlight.label}`),
                    ])
                  : null,
                el('li', {}, [
                  document.createTextNode(`${formatShortDate(event.publishedAt)} result published`),
                ]),
              ].filter(Boolean),
            ),
            buildSheetLink(event),
            buildResultsShareControl(event, { formatLabel, formatDate }),
          ].filter(Boolean),
        ),
        el(
          'ol',
          { className: 'results-podium' },
          event.podium.map((entry) => podiumRow(entry, chipFor)),
        ),
      ]),
      note
        ? el('p', {
            className: 'results-organiser-note',
            text: organiserNoteLine(event),
          })
        : null,
      buildScoringRecord(event.eventId, { client, title: event.eventName }),
    ].filter(Boolean),
  );
}

function archiveRow(event, client) {
  // `payload` is caller-assembled, unvalidated jsonb. Two shapes reach here: a podium entry, and (T-ARC.4) a named-only
  // STUB (`listing: 'named_only'`, no podium) that the archive pipeline writes for an event whose organiser did not list its
  // results. The stub is shown by name with no winner, never dropped: an unlisted event is still named (spec D-G21).
  const winner = Array.isArray(event.podium) ? event.podium[0] : null;
  // Marketing cannot import a format module outside the pure logic allowlist.
  const reported = event.source === 'organiser_reported';
  if (!winner && !reported && event.listing !== 'named_only') return null;
  const date = reported ? event.event_date : event.eventDate;
  const name = reported ? event.event_name : event.eventName;
  const label = reported ? 'Organiser-reported' : formatLabel(event.format);
  const placings = reported && Array.isArray(event.placings) ? event.placings : [];
  const first = placings
    .filter((p) => p?.place === 1)
    .map((p) => p.name)
    .join(', ');
  // Whose event it is (rows published before the name was stamped have none: nothing is shown for them).
  const organiser = publishedOrgName(event);
  const hasDetails = Boolean(winner) && !reported;
  const detailId = `archive-detail-${encodeURIComponent(event.eventId ?? name)}`;
  const row = el('tr', { className: 'results-archive-row', attrs: { 'data-search-main': '' } }, [
    el('td', { className: 'results-archive-date' }, [
      el('span', {
        className: 'tabular-nums',
        text: date && Number.isFinite(Date.parse(date + 'T00:00:00')) ? formatDate(date) : '—',
      }),
    ]),
    el('td', {}, [
      el('span', { className: 'results-archive-name', text: name }),
      el('span', { className: 'results-archive-format', text: label }),
      ...(organiser
        ? [
            el('span', { className: 'results-archive-organiser' }, [
              // Said, not just shown, so the line under the format is not mistaken for a venue or sponsor.
              el('span', { className: 'sr-only', text: 'Organised by ' }),
              document.createTextNode(organiser),
            ]),
          ]
        : []),
      ...(hasDetails ? [archiveToggle(detailId, name)] : []),
    ]),
    el('td', { text: event.city ?? '—' }),
    el('td', {
      className: 'results-archive-winner',
      text: reported ? first || '—' : winner ? winner.name : 'Results not published',
    }),
    el(
      'td',
      { className: 'results-archive-result' },
      winner ? [scoreCell(winner.correct, winner.total)] : [document.createTextNode('—')],
    ),
  ]);
  // One <tbody> per event: the row, and (for a podium event) a hidden detail row holding the results sheet link and the
  // "How it was scored" disclosure. The search box hides the whole group, so a row never loses its details.
  const detail = hasDetails
    ? el('tr', { className: 'results-archive-detail', attrs: { id: detailId, hidden: '' } }, [
        el('td', { attrs: { colspan: '5' } }, [
          el('div', { className: 'results-archive-detail-body' }, [
            buildSheetLink(event, { withName: true }),
            buildScoringRecord(event.eventId, { client, title: event.eventName }),
          ]),
        ]),
      ])
    : null;
  return el(
    'tbody',
    { className: 'results-archive-item', attrs: { 'data-search-row': '' } },
    detail ? [row, detail] : [row],
  );
}

// The button that opens an archive row's details. Kept a real button (Enter and Space), with its state in aria-expanded.
function archiveToggle(detailId, name) {
  const button = el('button', {
    className: 'results-archive-toggle',
    text: 'Details',
    attrs: {
      type: 'button',
      'aria-expanded': 'false',
      'aria-controls': detailId,
      'aria-label': `Details: ${name}`,
    },
  });
  button.addEventListener('click', () => {
    const open = button.getAttribute('aria-expanded') !== 'true';
    button.setAttribute('aria-expanded', String(open));
    button.textContent = open ? 'Hide details' : 'Details';
    // The accessible name must contain the visible words (WCAG 2.5.3), so it changes with the text.
    button.setAttribute('aria-label', `${open ? 'Hide details' : 'Details'}: ${name}`);
    const detail = button.closest('tbody')?.querySelector('.results-archive-detail');
    if (detail) detail.hidden = !open;
  });
  return button;
}

// "Earlier": the next results after the latest one, as a strip of cards. Each card opens that event's printable
// results sheet (the one version of an event's results, `?sheet=<id>`), so the browser's Back button returns here.
// Only a standard podium event gets a card; a named-only stub and an organiser-reported entry stay in the archive.
const EARLIER_MAX = 8;

function earlierCard(event) {
  const winner = event.podium[0];
  const meta = [event.eventDate ? formatDate(event.eventDate) : null, event.city]
    .filter(Boolean)
    .join(' · ');
  return el(
    'a',
    {
      className: 'results-earlier-card panel',
      attrs: { href: `/results/?sheet=${encodeURIComponent(event.eventId)}` },
    },
    [
      el('span', {
        className: 'results-earlier-meta tabular-nums',
        text: meta || formatLabel(event.format),
      }),
      el('span', { className: 'results-earlier-name', text: event.eventName }),
      el('span', { className: 'results-earlier-winner' }, [
        el('span', {
          className: 'results-earlier-rank',
          text: '01',
          attrs: { 'aria-hidden': 'true' },
        }),
        el('span', { className: 'sr-only', text: 'Winner: ' }),
        document.createTextNode(winner.name),
      ]),
    ],
  );
}

function buildEarlier(events) {
  const cards = events
    .filter(
      (event) =>
        Array.isArray(event.podium) && event.podium[0] && event.source !== 'organiser_reported',
    )
    .slice(0, EARLIER_MAX)
    .map(earlierCard);
  if (cards.length === 0) return null;
  return el(
    'section',
    { className: 'results-earlier', attrs: { 'aria-labelledby': 'earlier-title' } },
    [
      el('p', { className: 'results-kicker', text: 'Earlier' }),
      el('h2', { id: 'earlier-title', className: 'sr-only', text: 'Earlier results' }),
      buildStripScroller({ cards, label: 'earlier results' }),
    ],
  );
}

// A search box over the archive is only worth its space once there is something to search through.
const ARCHIVE_SEARCH_MIN_ROWS = 6;

function buildArchive(events, client) {
  const section = el(
    'section',
    { className: 'results-archive', attrs: { 'aria-labelledby': 'archive-title' } },
    [
      el('div', { className: 'results-archive-heading' }, [
        el('p', { className: 'results-kicker', text: 'Recent competitions' }),
        el('h2', { id: 'archive-title', text: 'The archive.' }),
      ]),
      el(
        'div',
        {
          className: 'results-table-wrap panel',
          attrs: {
            tabindex: '0',
            role: 'region',
            'aria-label': 'Published competition results, scrollable table',
          },
        },
        [
          el('table', { className: 'results-table' }, [
            el('caption', { className: 'sr-only', text: 'Published competition results' }),
            el('thead', {}, [
              el('tr', {}, [
                el('th', { attrs: { scope: 'col' }, text: 'Date' }),
                el('th', { attrs: { scope: 'col' }, text: 'Competition' }),
                el('th', { attrs: { scope: 'col' }, text: 'Location' }),
                el('th', { attrs: { scope: 'col' }, text: 'Winner' }),
                el('th', { attrs: { scope: 'col' }, text: 'Result' }),
              ]),
            ]),
            ...events.map((event) => archiveRow(event, client)).filter(Boolean),
          ]),
        ],
      ),
    ],
  );
  const wrap = section.querySelector('.results-table-wrap');
  const rowCount = wrap.querySelectorAll('[data-search-row]').length;
  if (rowCount >= ARCHIVE_SEARCH_MIN_ROWS) {
    wrap.before(
      buildTableSearch({
        scope: wrap,
        label: 'Search the archive',
        placeholder: 'Search competitions, winners, cities',
        noun: 'competitions',
      }),
    );
  }
  return section;
}

// A genuine empty state, distinct from a load error — this page has never
// had to represent "zero results published yet" before (the fake data was
// never empty), so nothing existing already covers it.
function buildEmptyState() {
  return el(
    'section',
    { className: 'results-hero page-hero', attrs: { 'aria-labelledby': 'results-title' } },
    [
      el('div', { className: 'page-hero-grid', attrs: { 'aria-hidden': 'true' } }),
      el('p', { className: 'page-hero-kicker', text: 'Seduh Score / Community archive' }),
      el('h1', { id: 'results-title' }, [
        document.createTextNode('Every table tells a '),
        el('span', { text: 'story.' }),
      ]),
      el('p', {
        className: 'page-hero-intro',
        text: 'No results published yet — check back soon.',
      }),
    ],
  );
}

// Loading and error states still need a page title, so a screen reader landing here hears where it is.
function buildStateTitle() {
  return el('h1', { id: 'results-title', text: 'Results' });
}

function buildLoadingState() {
  return el(
    'section',
    { className: 'results-hero page-hero', attrs: { 'aria-labelledby': 'results-title' } },
    [
      buildStateTitle(),
      el('div', {
        className: 'screen-feedback',
        text: 'Loading results…',
        attrs: { role: 'status', 'aria-live': 'polite' },
      }),
    ],
  );
}

function buildErrorState(message) {
  return el(
    'section',
    { className: 'results-hero page-hero', attrs: { 'aria-labelledby': 'results-title' } },
    [
      buildStateTitle(),
      el('div', {
        className: 'screen-feedback',
        text: message,
        attrs: { role: 'status', 'aria-live': 'polite', tabindex: '-1' },
      }),
    ],
  );
}

function toEventPayload(row) {
  return { ...row.payload, publishedAt: row.published_at, eventId: row.event_id };
}

// `countryChip` is for tests (both states of the country-pages switch); production uses the real chip builder.
export async function mountResultsScreen(root, { client, countryChip = buildCountryChip } = {}) {
  function renderMain(...children) {
    root.replaceChildren(
      el('main', { className: 'results-page', attrs: { 'data-surface': 'stage' } }, [
        buildPublicHeader({ active: 'results' }),
        ...children,
        buildPublicFooter({ companionHref: '/', companionText: 'Back to Seduh Score →' }),
      ]),
    );
  }

  renderMain(buildLoadingState());

  let rows;
  try {
    rows = await raceTimeout(listPublishedResults(client), DEFAULT_LOAD_TIMEOUT_MS);
  } catch (err) {
    renderMain(
      buildErrorState(
        err.timedOut
          ? 'This is taking longer than expected — check your connection and try again.'
          : 'Something went wrong loading results — please try again.',
      ),
    );
    return;
  }

  if (rows.length === 0) {
    renderMain(buildEmptyState());
    return;
  }

  const events = rows.map(toEventPayload);
  // The "Latest result" feature needs a podium; a named-only stub (T-ARC.4) goes to the archive table by name instead.
  const latest = events.find((event) => event.podium?.[0]) ?? null;
  const stats = {
    events: events.length,
    results: events.reduce((sum, event) => sum + (event.competitors ?? 0), 0),
    cities: new Set(events.map((event) => event.city).filter(Boolean)).size,
  };

  const hero = buildHero(stats);
  const latestSection = latest ? buildLatestResult(latest, client, countryChip) : null;
  // The latest podium is already the "Latest result" feature above — the archive
  // table below covers everything else, not a repeat of the same row.
  const rest = events.filter((event) => event !== latest);
  const earlierSection = buildEarlier(rest);
  const archiveSection = rest.length > 0 ? buildArchive(rest, client) : null;

  renderMain(
    hero,
    ...(latestSection ? [latestSection] : []),
    ...(earlierSection ? [earlierSection] : []),
    ...(archiveSection ? [archiveSection] : []),
  );

  // Claimed competitors' names become links once the database says discovery is open; never awaited, never an error.
  if (latest) void linkClaimedNames(latestSection, latest.eventId, client);
  if (latestSection) revealOnScroll(latestSection);
  if (archiveSection) revealOnScroll(archiveSection);
}
