// Public Results archive — a highlights/testimonial-style page showcasing
// published competition results. Reads real data via
// core/publicResults.js's listPublishedResults() (anon-safe), populated by
// an organiser's explicit "Publish to results archive" action
// (src/formats/cup-taster/reportScreen.js's "Public results" card). Linked from the public header
// and the landing nav since 2026-10-05, once a real event was published; still `noindex`
// (results/index.html). Each event also links to its printable results sheet (resultsSheet.js,
// /results/?sheet=<event id>).
import { el, withSrExpansion } from '../core/dom.js';
import { ordinalLabel } from '../core/ordinal.js';
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from '../core/timeout.js';
import { linkClaimedNames } from '../core/seduhDiscovery.js';
import { listPublishedResults, publishedOrgName } from '../core/publicResults.js';
import { buildTableSearch } from '../core/tableSearch.js';
import { buildStripScroller } from '../core/stripScroller.js';
import { buildPageBand } from './pageBand.js';
import { buildPublicFooter } from './publicFooter.js';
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

const TITLE = 'Every table tells a story.';
const INTRO =
  'A living record of competition days run with Seduh Score, and the people behind the results.';

// A long name steps down a size so it stays on one line where it can.
const LONG_NAME = 12;

// The podium as three lines, longest first. Only a winner gets the gold line (`.win-line`, tokens/base.css): it draws
// itself across to the edge of the screen when the page opens, and the name lands on it.
function podiumRow(entry, chipFor) {
  const won = entry.rank === 1;
  const long = String(entry.name ?? '').length > LONG_NAME;
  return el(
    'li',
    { className: `results-podium-row${won ? ' results-podium-won' : ''}` },
    [
      el('span', {
        className: 'results-podium-rank tabular-nums',
        text: Number.isInteger(entry.rank) ? ordinalLabel(entry.rank) : '—',
      }),
      el(
        'div',
        { className: 'results-podium-who' },
        [
          // data-profile-*: lets core/seduhDiscovery.js link a CLAIMED, public competitor (only while discovery is open).
          el('span', {
            className: `results-podium-name${won ? ` name-title${long ? ' results-podium-long' : ''}` : ''}`,
            text: entry.name,
            attrs: { 'data-profile-name': entry.name, 'data-profile-cafe': entry.cafe ?? '' },
          }),
          // `cafe` is optional (null when the finisher's entry has none), and appendChild(null) throws: filtered below.
          entry.cafe ? el('span', { className: 'results-podium-venue', text: entry.cafe }) : null,
          // A team's country (a BTC row; today's published payloads carry none, so this draws nothing). The chip is
          // null while the country pages are not public (core/countryPages.js).
          chipFor(entry.country),
        ].filter(Boolean),
      ),
      // A knockout publishes no score, so there is nothing to show beside the name.
      Number.isFinite(entry.correct) ? scoreCell(entry.correct, entry.total) : null,
      won ? el('span', { className: 'win-line', attrs: { 'aria-hidden': 'true' } }) : null,
    ].filter(Boolean),
  );
}

// Every published event has a printable sheet (resultsSheet.js): the podium by default, the full
// standings when the organiser published them. The sheet is a page of its own, so this is a plain
// link; "Save as PDF" happens in the print dialog it opens.
const sheetHref = (event) => `/results/?sheet=${encodeURIComponent(event.eventId)}`;

function buildSheetLink(event) {
  return el('p', { className: 'results-sheet-link-row' }, [
    el('a', {
      className: 'results-sheet-link',
      text: `Results sheet — ${event.eventName} (print or save as PDF)`,
      attrs: { href: sheetHref(event) },
    }),
  ]);
}

// The latest winner sits in the green band, so it is the first thing on the page. `eventDate` and `city` may be null
// (published without them): each is left out, never formatted (formatDate throws on null).
function buildLatestResult(event, chipFor) {
  const organiser = publishedOrgName(event);
  const facts = [
    formatLabel(event.format),
    event.eventDate ? formatDate(event.eventDate) : null,
    event.city,
  ].filter(Boolean);
  const meta = `${facts.join(', ')}${organiser ? `. Organised by ${organiser}` : ''}`;
  const share = buildResultsShareControl(event, { formatLabel, formatDate });
  return el(
    'section',
    { className: 'site-wrap results-latest', attrs: { 'aria-labelledby': 'latest-title' } },
    [
      el('h2', {
        id: 'latest-title',
        className: 'results-latest-title',
        text: `Latest: ${event.eventName}`,
      }),
      el('p', { className: 'results-latest-meta', text: meta }),
      el(
        'ol',
        { className: 'results-podium' },
        event.podium.map((entry) => podiumRow(entry, chipFor)),
      ),
      el(
        'div',
        { className: 'results-latest-actions' },
        [
          el(
            'a',
            {
              className: 'results-sheet-open action action-primary btn-bevel',
              attrs: { href: sheetHref(event) },
            },
            [
              document.createTextNode('Open results sheet'),
              el('span', { className: 'sr-only', text: ` for ${event.eventName}` }),
            ],
          ),
          share,
        ].filter(Boolean),
      ),
    ],
  );
}

// The quiet half of the latest result, on the page below the band: its numbers, the organiser's note, how it was scored.
function buildLatestDetails(event, client) {
  const highlight = highlightFactFor(event);
  const note = organiserNoteFor(event);
  const fact = (value, label) =>
    el('li', {}, [
      el('b', { className: 'tabular-nums', text: String(value) }),
      document.createTextNode(` ${label}`),
    ]);
  return el(
    'section',
    {
      className: 'site-wrap results-details',
      attrs: { 'aria-label': `More about ${event.eventName}` },
    },
    [
      el(
        'ul',
        { className: 'results-fact-list' },
        [
          Number.isFinite(event.competitors) ? fact(event.competitors, 'competitors') : null,
          Number.isFinite(event.rounds) ? fact(event.rounds, 'rounds') : null,
          highlight
            ? el('li', {}, [
                el('b', { className: 'tabular-nums' }, [
                  ...withSrExpansion(highlight.value, highlight.speakAs),
                ]),
                document.createTextNode(` ${highlight.label}`),
              ])
            : null,
          el('li', { text: `Published ${formatShortDate(event.publishedAt)}` }),
        ].filter(Boolean),
      ),
      note
        ? el('p', { className: 'results-organiser-note', text: organiserNoteLine(event) })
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
  // Below 900px the rows are laid out as blocks (results.css), which drops the browser's own table roles: they are
  // written out, so a screen reader still hears a table.
  const cell = (className, children) =>
    el('td', { className: `results-archive-cell ${className}`, attrs: { role: 'cell' } }, children);
  const row = el(
    'tr',
    { className: 'results-archive-row', attrs: { role: 'row', 'data-search-main': '' } },
    [
      cell('results-archive-date tabular-nums', [
        document.createTextNode(
          date && Number.isFinite(Date.parse(date + 'T00:00:00')) ? formatDate(date) : '—',
        ),
      ]),
      cell('results-archive-event', [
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
      ]),
      cell(`results-archive-city${event.city ? '' : ' results-archive-none'}`, [
        document.createTextNode(event.city ?? '—'),
      ]),
      cell('results-archive-winner', [
        document.createTextNode(
          reported ? first || '—' : winner ? winner.name : 'Results not published',
        ),
      ]),
      cell(
        `results-archive-result${Number.isFinite(winner?.correct) ? '' : ' results-archive-none'}`,
        [winner ? scoreCell(winner.correct, winner.total) : document.createTextNode('—')],
      ),
      cell('results-archive-open', hasDetails ? [archiveToggle(detailId, name)] : []),
    ],
  );
  // One <tbody> per event: the row, and (for a podium event) a hidden detail row holding the results sheet link and the
  // "How it was scored" disclosure. The search box hides the whole group, so a row never loses its details.
  const detail = hasDetails
    ? el(
        'tr',
        {
          className: 'results-archive-detail',
          attrs: { id: detailId, role: 'row', hidden: '' },
        },
        [
          el('td', { attrs: { colspan: '6', role: 'cell' } }, [
            el('div', { className: 'results-archive-detail-body' }, [
              buildSheetLink(event),
              buildScoringRecord(event.eventId, { client, title: event.eventName }),
            ]),
          ]),
        ],
      )
    : null;
  return el(
    'tbody',
    { className: 'results-archive-item', attrs: { role: 'rowgroup', 'data-search-row': '' } },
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
    .join(', ');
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
    {
      className: 'site-wrap site-section results-earlier',
      attrs: { 'aria-labelledby': 'earlier-title' },
    },
    [
      el('h2', { id: 'earlier-title', className: 'site-heading', text: 'Earlier results' }),
      buildStripScroller({ cards, label: 'earlier results' }),
    ],
  );
}

// A search box over the archive is only worth its space once there is something to search through.
const ARCHIVE_SEARCH_MIN_ROWS = 6;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// "4 competitions, 140 competitor results, 2 cities", over everything published (the latest included).
export function archiveTotals(events) {
  const results = events.reduce((sum, event) => sum + (event.competitors ?? 0), 0);
  const cities = new Set(events.map((event) => event.city).filter(Boolean)).size;
  return [
    plural(events.length, 'competition', 'competitions'),
    results ? plural(results, 'competitor result', 'competitor results') : null,
    cities ? plural(cities, 'city', 'cities') : null,
  ]
    .filter(Boolean)
    .join(', ');
}

const COLUMNS = ['Date', 'Competition', 'Location', 'Winner', 'Result'];

function buildArchive(events, client, totals) {
  const headCell = (text) => el('th', { text, attrs: { scope: 'col', role: 'columnheader' } });
  const section = el(
    'section',
    {
      className: 'site-wrap site-section results-archive',
      attrs: { 'aria-labelledby': 'archive-title' },
    },
    [
      el('div', { className: 'site-section-head' }, [
        el('h2', { id: 'archive-title', className: 'site-heading', text: 'The archive' }),
        el('p', { className: 'site-note results-totals', text: `${totals} so far` }),
      ]),
      el('div', { className: 'results-table-wrap' }, [
        el(
          'table',
          {
            className: 'results-table',
            attrs: { role: 'table', 'aria-label': 'Published competition results' },
          },
          [
            el('thead', { attrs: { role: 'rowgroup' } }, [
              el('tr', { attrs: { role: 'row' } }, [
                ...COLUMNS.map((text) => headCell(text)),
                el('th', { attrs: { scope: 'col', role: 'columnheader' } }, [
                  el('span', { className: 'sr-only', text: 'Details' }),
                ]),
              ]),
            ]),
            ...events.map((event) => archiveRow(event, client)).filter(Boolean),
          ],
        ),
      ]),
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

// The podium's own rows, empty, while the results load: the page keeps its shape and the names land where the bars were.
// Hollow, still and hidden from assistive tech, so it can never read as a result (the rules of core/skeletonBoard.js).
function podiumOutline() {
  const bar = (part) => el('span', { className: `results-outline-bar results-outline-${part}` });
  return el('div', { className: 'site-wrap results-outline', attrs: { 'aria-hidden': 'true' } }, [
    el(
      'div',
      { className: 'results-podium' },
      ['results-podium-won', '', ''].map((won) =>
        el('div', { className: `results-podium-row ${won}`.trim() }, [
          el('span', { className: 'results-podium-rank' }),
          el('span', { className: 'results-podium-who' }, [
            el('span', { className: 'results-podium-name' }, [bar('name')]),
          ]),
        ]),
      ),
    ),
    bar('action'),
  ]);
}

// Loading and errors keep a plain page title, so a screen reader landing here hears where it is; `message` is the state.
function stateBand(message, { attrs = {}, below = [] } = {}) {
  return buildPageBand({
    active: 'results',
    title: 'Results',
    titleId: 'results-title',
    children: [
      el('p', {
        className: 'site-wrap results-state',
        text: message,
        attrs: { role: 'status', 'aria-live': 'polite', ...attrs },
      }),
      ...below,
    ],
  });
}

function toEventPayload(row) {
  return { ...row.payload, publishedAt: row.published_at, eventId: row.event_id };
}

// `countryChip` is for tests (both states of the country-pages switch); production uses the real chip builder.
export async function mountResultsScreen(root, { client, countryChip = buildCountryChip } = {}) {
  function renderMain(band, ...children) {
    root.replaceChildren(
      el('main', { className: 'site-page results-page' }, [
        band,
        ...children,
        buildPublicFooter({ companionHref: '/', companionText: 'Back to Seduh Score →' }),
      ]),
    );
  }

  renderMain(stateBand('Loading results…', { below: [podiumOutline()] }));

  let rows;
  try {
    rows = await raceTimeout(listPublishedResults(client), DEFAULT_LOAD_TIMEOUT_MS);
  } catch (err) {
    renderMain(
      stateBand(
        err.timedOut
          ? 'This is taking longer than expected. Check your connection and try again.'
          : 'Something went wrong loading results. Please try again.',
        { attrs: { tabindex: '-1' } },
      ),
    );
    return;
  }

  const band = (intro, children = []) =>
    buildPageBand({ active: 'results', title: TITLE, titleId: 'results-title', intro, children });
  if (rows.length === 0) {
    renderMain(band('No results published yet. The first one will appear here.'));
    return;
  }

  const events = rows.map(toEventPayload);
  // The "Latest" feature needs a podium; a named-only stub (T-ARC.4) goes to the archive table by name instead.
  const latest = events.find((event) => event.podium?.[0]) ?? null;
  const latestSection = latest ? buildLatestResult(latest, countryChip) : null;
  // The latest podium is already in the band: what follows covers everything else, not a repeat of the same row.
  const rest = events.filter((event) => event !== latest);
  const earlierSection = buildEarlier(rest);

  renderMain(
    band(INTRO, latestSection ? [latestSection] : []),
    ...[
      latest ? buildLatestDetails(latest, client) : null,
      earlierSection,
      rest.length > 0 ? buildArchive(rest, client, archiveTotals(events)) : null,
    ].filter(Boolean),
  );

  // Claimed competitors' names become links once the database says discovery is open; never awaited, never an error.
  if (latest) void linkClaimedNames(latestSection, latest.eventId, client);
}
