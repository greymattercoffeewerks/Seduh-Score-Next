// Public format tour. It states the current truth: Cup Taster, BTC, Throwdown and Liga Seduh are live, the rest is on the way,
// and Community tools are separate link-out utilities.
//
// V6 (Petrol RON 98): the green band names the page and holds the format picker, each format with its own small shape;
// then the comparison, a section per live format with a small working stage (formatStages.js), what every format shares,
// what is coming, and the Community tools. Everything format-shaped is read from ONE list (tourFormats.js), so a new
// format or mode is a list entry, not a page edit: `mountTourScreen(root, { formats })` takes a different list for the
// tests. Only STAGES below names a format.
//
// Static: no router, auth or Supabase, and nothing from src/formats/ or beyond core's plain DOM helpers.
import { el } from '../core/dom.js';
import { buildTableSearch } from '../core/tableSearch.js';
import { buildChipFilter } from '../core/chipFilter.js';
import { formatShape } from './formatShapes.js';
import { bracketStage, cupStage, leagueStage, teamStage } from './formatStages.js';
import { buildPageBand } from './pageBand.js';
import { buildPublicFooter } from './publicFooter.js';
import {
  COMPARE_ROWS,
  FORMATS,
  STATUS_LABELS,
  countLine,
  countWord,
  liveFormats,
  onTheWay,
  pickerFormats,
  waysToPlay,
} from './tourFormats.js';

const stateWord = (status) => STATUS_LABELS[status] ?? status;
const heading = (id, text) => el('h2', { id, className: 'site-heading', text });
const note = (text) => el('p', { className: 'site-note', text });

const kindSlug = (kind) =>
  String(kind ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// ---------- the band and its picker ----------

const modeText = (mode) =>
  mode.status === 'live' ? mode.name : `${mode.name} (${stateWord(mode.status).toLowerCase()})`;

function pickCard(format) {
  const live = format.status === 'live';
  return el(
    'a',
    {
      className: `tour-pick${live ? '' : ' tour-pick-future'}`,
      attrs: {
        href: live ? `#${format.id}` : '#next',
        'data-format': format.id,
        'data-chip': kindSlug(format.kind),
      },
    },
    [
      formatShape(format.icon),
      el('b', { className: 'tour-pick-name', text: format.name }),
      el('span', { className: 'tour-pick-text', text: format.description }),
      ...(live
        ? []
        : [el('span', { className: 'tour-pick-state', text: stateWord(format.status) })]),
      ...(format.modes.length
        ? [
            el('span', {
              className: 'tour-pick-modes',
              text: format.modes.map(modeText).join(', '),
            }),
          ]
        : []),
    ],
  );
}

function buildBand(formats) {
  return buildPageBand({
    active: 'tour',
    title: 'A better way to run the floor.',
    titleId: 'tour-title',
    intro: `${countWord(liveFormats(formats).length)} live formats in one organiser console, with audience screens built in and free community tools around them.`,
    children: [
      el(
        'nav',
        { className: 'site-wrap tour-picker', attrs: { 'aria-label': 'Formats' } },
        pickerFormats(formats).map(pickCard),
      ),
    ],
  });
}

// ---------- comparison table ----------

// A table with room; without it each row becomes a block that names the format in front of every value (tour.css). The
// table roles are written out because a laid-out row loses the browser's own.
function buildCompare(formats) {
  const cols = liveFormats(formats).filter((f) => f.compare);
  if (!cols.length) return null;
  const row = (label, pick) =>
    el('tr', { className: 'tour-compare-row', attrs: { role: 'row', 'data-search-row': '' } }, [
      el('th', { attrs: { scope: 'row', role: 'rowheader' }, text: label }),
      ...cols.map((f) =>
        el('td', {
          text: pick(f) ?? '',
          attrs: { role: 'cell', 'data-label': f.name, 'data-chip': kindSlug(f.kind) },
        }),
      ),
    ]);
  const section = el(
    'section',
    {
      className: 'site-wrap site-section tour-compare',
      attrs: { 'aria-labelledby': 'compare-title' },
    },
    [
      heading('compare-title', 'Pick the format for your day.'),
      note(
        'They run from the same console on a tablet or laptop. The difference is who competes and how a winner is decided.',
      ),
      el(
        'table',
        { className: 'tour-table', attrs: { role: 'table', 'aria-labelledby': 'compare-title' } },
        [
          el('thead', { attrs: { role: 'rowgroup' } }, [
            el('tr', { attrs: { role: 'row' } }, [
              el('th', { attrs: { scope: 'col', role: 'columnheader' } }, [
                el('span', { className: 'sr-only', text: 'At a glance' }),
              ]),
              ...cols.map((f) =>
                el(
                  'th',
                  {
                    attrs: { scope: 'col', role: 'columnheader', 'data-chip': kindSlug(f.kind) },
                  },
                  [
                    f.section
                      ? el('a', {
                          className: 'tour-col-name',
                          text: f.name,
                          attrs: { href: `#${f.id}` },
                        })
                      : el('span', { className: 'tour-col-name', text: f.name }),
                  ],
                ),
              ),
            ]),
          ]),
          el('tbody', { attrs: { role: 'rowgroup' } }, [
            row('In a line', (f) => f.description),
            ...COMPARE_ROWS.map(({ key, label }) => row(label, (f) => f.compare[key])),
          ]),
        ],
      ),
    ],
  );
  section.querySelector('.tour-table').before(
    buildTableSearch({
      scope: section,
      placeholder: 'Search, e.g. judges or teams',
      noun: 'rows',
    }),
  );
  return section;
}

// ---------- live format sections ----------

// The only place a format id is named: its stage. A live format with no entry here is a text-only section.
const STAGES = {
  'cup-taster': cupStage,
  btc: teamStage,
  throwdown: bracketStage,
  'liga-seduh': leagueStage,
};

function modesList(format) {
  const modes = waysToPlay(format);
  if (!modes.length) return null;
  return el('div', { className: 'tour-modes' }, [
    el('h3', { className: 'tour-modes-title', text: 'Ways to play' }),
    el(
      'ul',
      { className: 'tour-modes-list' },
      modes.map((mode) =>
        el('li', { className: 'tour-mode' }, [
          el('b', { text: mode.name }),
          el('span', { className: 'tour-mode-state', text: stateWord(mode.status) }),
          el('p', { text: mode.description }),
        ]),
      ),
    ),
  ]);
}

function buildFormat(format, index) {
  const { section } = format;
  const media = STAGES[format.id]?.() ?? null;
  const copy = el(
    'div',
    { className: 'tour-format-copy' },
    [
      el('h2', { id: `${format.id}-title`, className: 'page-title', text: format.name }),
      el('p', { className: 'tour-kicker', text: section.kicker }),
      el('p', { className: 'site-note tour-copy', text: section.copy }),
      section.gets?.length
        ? el(
            'ul',
            { className: 'tour-gets' },
            section.gets.map((line) => el('li', { text: line })),
          )
        : null,
      modesList(format),
      section.note ? el('p', { className: 'tour-note', text: section.note }) : null,
      el('a', {
        className: 'tour-primary-link action action-primary btn-bevel',
        text: `Open ${format.name}`,
        attrs: { href: '/app/#/events' },
      }),
    ].filter(Boolean),
  );
  return el(
    'section',
    {
      className: `site-wrap tour-format${media ? '' : ' tour-format-solo'}${index % 2 ? ' tour-flip' : ''}`,
      attrs: { id: format.id, 'aria-labelledby': `${format.id}-title` },
    },
    media ? [copy, media] : [copy],
  );
}

// ---------- built for the room ----------

// Each claim holds for all four live formats (checked in code 2026-11-13, Liga Seduh 2026-12-24): both audience views (liveSurfaces.js),
// the offline outbox, the TEST marking on the live payloads, and the organisation's team logins (core/team.js).
const SHARED = [
  {
    title: 'Audience screens',
    text: "A projector view for the venue and a phone view for the crowd, both with your organisation's link.",
  },
  {
    title: 'Patchy Wi-Fi is fine',
    text: 'Scores are saved on the device first and sent when the connection comes back.',
  },
  {
    title: 'Test events look like tests',
    text: 'A practice run is clearly marked TEST on the audience screens, so nobody mistakes it for the real thing.',
  },
  {
    title: 'A team at the table',
    text: 'Give each helper their own login for your organisation.',
  },
];

function buildShared() {
  return el(
    'section',
    {
      className: 'site-wrap site-section tour-shared',
      attrs: { 'aria-labelledby': 'shared-title' },
    },
    [
      heading('shared-title', 'Built for the room.'),
      el(
        'div',
        { className: 'tour-four' },
        SHARED.map((item) =>
          el('div', { className: 'tour-four-item' }, [
            el('h3', { text: item.title }),
            el('p', { text: item.text }),
          ]),
        ),
      ),
    ],
  );
}

// ---------- on the way ----------

function buildOnTheWay(formats) {
  const rows = onTheWay(formats);
  if (!rows.length) return null;
  return el(
    'section',
    {
      className: 'site-wrap site-section tour-planned',
      attrs: { id: 'next', 'aria-labelledby': 'next-title' },
    },
    [
      el('div', { className: 'site-section-head' }, [
        heading('next-title', 'What’s coming next.'),
        el('p', { className: 'site-note tour-tally', text: countLine(formats) }),
      ]),
      el(
        'ul',
        { className: 'tour-next-list' },
        rows.map((row) =>
          el('li', { className: 'tour-next', attrs: { 'data-key': row.key } }, [
            formatShape(row.icon),
            el('div', { className: 'tour-next-copy' }, [
              el('h3', { text: row.name }),
              el('p', { className: 'tour-family', text: row.family }),
              el('p', { className: 'tour-next-text', text: row.text }),
            ]),
            el('span', { className: 'tour-next-state', text: stateWord(row.status) }),
          ]),
        ),
      ),
    ],
  );
}

// ---------- community ----------

// Descriptions follow each tool's own page (checked 2026-11-13). Guess the Bean keeps its existing line.
const COMMUNITY_TOOLS = [
  {
    title: 'Competition Timer',
    description: 'A free timer for heats, brews and cupping rounds.',
    href: '/tools/timer/',
  },
  {
    title: 'Brew Planner',
    description:
      'Plan the batches for a triangulation heat: how many, which machine, and when to start brewing.',
    href: '/tools/brew-planner/',
  },
  {
    title: 'Random Selector',
    description: 'A split-flap draw for competition turns, prizes and community events.',
    href: '/tools/random-selector/',
  },
  {
    title: 'Guess the Bean',
    description:
      'Set the jar, share the link, and let the room guess with a live display built in.',
    href: '/guess-the-bean/',
  },
];

function buildCommunity() {
  return el(
    'section',
    {
      className: 'site-wrap site-section tour-community',
      attrs: { id: 'community', 'aria-labelledby': 'community-title' },
    },
    [
      heading('community-title', 'Useful beyond the heat.'),
      note('Free tools for setting up a room, running a booth or bringing people in.'),
      el(
        'div',
        { className: 'tour-four' },
        COMMUNITY_TOOLS.map(({ title, description, href }) =>
          el('a', { className: 'tour-four-item tour-four-link', attrs: { href } }, [
            el('h3', { text: title }),
            el('p', { text: description }),
          ]),
        ),
      ),
      el('a', {
        className: 'tour-community-link action action-outline',
        text: 'Explore all Community tools',
        attrs: { href: '/community/' },
      }),
    ],
  );
}

export function mountTourScreen(root, { formats = FORMATS } = {}) {
  const live = liveFormats(formats).filter((f) => f.section);
  root.replaceChildren(
    el(
      'main',
      { className: 'tour-page site-page' },
      [
        buildBand(formats),
        buildCompare(formats),
        el('div', { className: 'tour-formats' }, live.map(buildFormat)),
        buildShared(),
        buildOnTheWay(formats),
        buildCommunity(),
        buildPublicFooter({
          companionHref: '/community/',
          companionText: 'Community Tools →',
        }),
      ].filter(Boolean),
    ),
  );
  addKindFilter(root, formats);
}

// The filter chips beside the comparison's search box: one per kind of live format ("Individual", "Teams", "1v1").
// They hide the other kinds' picker cards and comparison columns together, so they scope the whole page.
function addKindFilter(root, formats) {
  const kinds = [];
  for (const f of liveFormats(formats).filter((x) => x.compare)) {
    if (f.kind && !kinds.some((k) => k.value === kindSlug(f.kind))) {
      kinds.push({ value: kindSlug(f.kind), label: f.kind });
    }
  }
  const search = root.querySelector('.tour-compare .table-search');
  if (!search || kinds.length < 2) return;
  search.after(
    buildChipFilter({
      scope: root.querySelector('main'),
      chips: kinds,
    }),
  );
}
