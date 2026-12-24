// The landing page (V6, Petrol RON 98). The product is the hero: a sample event day the visitor can play, on the green
// opening band, with a switch that cuts the venue wifi (eventDayDemo.js). Under it: Seduh ID search, one real published
// result, the formats, the prices and the free tools. Earlier identities are in CLAUDE.md's history.
//
// The page is complete without the network. Three optional loaders add to it, each late, each through a narrow
// anonymous door, and none of them ever empties or moves what is already there: see mountLandingScreen.
//
// Built with core/dom.js's el() (textContent only, no innerHTML).
import { el, svgEl } from '../core/dom.js';
import { cleanOrgName } from '../core/orgLabel.js';
import {
  applyConsoleSurface,
  buildSurfaceSwitch,
  initConsoleSurface,
} from '../core/consoleSurface.js';
import { buildEventDay } from './eventDayDemo.js';
import { TIERS } from './pricingContent.js';
import { buildPublicFooter } from './publicFooter.js';
import {
  FIND_HREF,
  FIND_TEXT,
  REQUEST_ACCESS_HREF,
  REQUEST_ACCESS_TEXT,
  addFindLink,
  buildPublicHeader,
} from './publicHeader.js';

const FIELD = { 'data-surface': 'field' };

const textLink = (text, href) => el('a', { className: 'home-text-link', text, attrs: { href } });
const heading = (text, id) => el('h2', { className: 'home-heading', text, id });
const body = (text) => el('p', { className: 'home-body', text });
const requestAccess = () =>
  el('a', {
    className: 'home-action action action-primary btn-bevel',
    text: REQUEST_ACCESS_TEXT,
    attrs: { href: REQUEST_ACCESS_HREF },
  });

// ---- the status line: one row above the header, always there, so news never moves the page ----
//
// It says the most newsworthy true thing: a listed live event, else the newest published result, else what the
// platform runs. Rows come tidy and typed from core/publicLiveNow.js; a row of a kind this page does not know is
// skipped, which is how a registration row can be added later. It never rotates or flashes.
function buildStatusLine() {
  const node = el('section', {
    className: 'home-news',
    attrs: { ...FIELD, 'aria-label': 'Latest from Seduh Score' },
  });
  let isLive = false;

  function show({ live = false, label, text, link, extra = [] }) {
    node.classList.toggle('home-news-live', live);
    node.replaceChildren(
      el('div', { className: 'home-news-row home-wrap' }, [
        el('span', {
          className: live ? 'home-news-blip status-live-dot' : 'home-news-blip',
          attrs: { 'aria-hidden': 'true' },
        }),
        el('p', { className: 'home-news-text' }, [
          el('strong', { text: label }),
          document.createTextNode(` ${text}`),
        ]),
        link,
        ...extra.slice(0, 1),
      ]),
      ...extra.slice(1),
    );
  }

  show({
    label: 'Ready to run:',
    text: 'three formats',
    link: el('a', { className: 'home-news-link', text: 'See how', attrs: { href: '/tour/' } }),
  });

  return {
    node,
    showResult(facts) {
      if (isLive) return;
      show({
        label: 'Latest result:',
        text: facts.org ? `${facts.name} by ${facts.org}` : facts.name,
        link: el('a', {
          className: 'home-news-link',
          text: 'Open',
          attrs: { href: facts.href, 'aria-label': `Open the results of ${facts.name}` },
        }),
      });
    },
    showLive({ rows, total }) {
      const live = rows.filter((row) => row.kind === 'live');
      if (!live.length) return;
      isLive = true;
      const [first, ...others] = live;
      show({
        live: true,
        label: 'Live now:',
        text: named(first),
        link: el('a', {
          className: 'home-news-link',
          text: 'Watch',
          attrs: { href: first.href, 'aria-label': `Watch ${named(first)} live` },
        }),
        extra: moreLive(others, Math.max(total, live.length) - 1),
      });
    },
  };
}

const named = (row) => (row.orgName ? `${row.eventName} by ${row.orgName}` : row.eventName);

// Everything past the first live event sits behind a disclosure, so the line stays one row: [button, panel] or [].
function moreLive(others, count) {
  if (count < 1) return [];
  const panelId = 'home-news-more';
  const button = el('button', {
    className: 'home-news-more-button',
    text: `+${count} more`,
    attrs: {
      type: 'button',
      'aria-expanded': 'false',
      'aria-controls': panelId,
      'aria-label': `${count} more live`,
    },
  });
  const unseen = count - others.length;
  const panel = el('ul', { className: 'home-news-more home-wrap', id: panelId }, [
    ...others.map((row) =>
      el('li', {}, [
        el('a', {
          className: 'home-news-link',
          text: named(row),
          attrs: { href: row.href, 'aria-label': `Watch ${named(row)} live` },
        }),
      ]),
    ),
    ...(unseen > 0 ? [el('li', { text: `and ${unseen} more live now` })] : []),
  ]);
  panel.hidden = true;
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', String(!panel.hidden));
  });
  return [button, panel];
}

// ---- the opening band: title, bracket, three screens, clock ----

function buildOpening(status, header) {
  const band = el('div', { className: 'home-opening' });
  const day = buildEventDay(band);
  const title = el('section', { className: 'home-title home-wrap', attrs: FIELD }, [
    el('h1', { className: 'page-title', text: 'From the first draw to the last result.' }),
    el('div', {}, [
      el('p', { className: 'home-title-intro' }, [
        el('span', {
          className: 'home-title-intro-more',
          text: 'Seduh Score runs the whole event day. ',
        }),
        document.createTextNode('Play this sample one, then cut the wifi and see what happens.'),
      ]),
      el('div', { className: 'home-title-actions' }, [
        requestAccess(),
        textLink('Take the tour', '/tour/'),
      ]),
    ]),
  ]);
  band.append(day.backdrop, status, header, title, day.bracket, day.screens, day.clock);
  return { band, start: day.start };
}

// ---- Seduh ID search (only once the database says search is open) ----

function findSection() {
  const input = el('input', {
    className: 'home-find-input',
    id: 'home-find-q',
    attrs: {
      name: 'q',
      type: 'search',
      minlength: '2',
      maxlength: '40',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      enterkeyhint: 'search',
      placeholder: 'Name, handle or café',
    },
  });
  const section = el(
    'section',
    { className: 'home-find home-wrap', attrs: { 'aria-labelledby': 'home-find-title' } },
    [
      el('div', {}, [
        heading('Find a competitor.', 'home-find-title'),
        body('A Seduh ID is a competitor’s own record, built from the events they have entered.'),
      ]),
      el(
        'form',
        {
          className: 'home-find-form',
          attrs: { action: FIND_HREF, method: 'get', role: 'search', 'aria-label': FIND_TEXT },
        },
        [
          el('label', {
            className: 'home-find-label',
            text: 'Name, handle or café',
            attrs: { for: 'home-find-q' },
          }),
          el('div', { className: 'home-find-box' }, [
            input,
            el('button', {
              className: 'home-action action action-primary',
              text: 'Search',
              attrs: { type: 'submit' },
            }),
          ]),
          textLink('Browse by country', FIND_HREF),
        ],
      ),
    ],
  );
  function open() {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
    input.focus({ preventScroll: true });
  }
  return { section, open };
}

// ---- proof: the newest published event, beside a real photo ----

const EVENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const LATEST_DATE_FORMAT = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

// Reduces a public_results row to the public facts this page shows, or null if the row is unusable. The payload is
// unvalidated jsonb, so every field is type-checked; nothing else (no competitor, no score) is read.
function latestEventFacts(row) {
  const payload = row?.payload;
  const name = typeof payload?.eventName === 'string' ? payload.eventName.trim() : '';
  if (!name || typeof row?.event_id !== 'string' || !EVENT_ID_PATTERN.test(row.event_id))
    return null;
  let date = null;
  if (typeof payload.eventDate === 'string' && ISO_DATE_PATTERN.test(payload.eventDate)) {
    const parsed = new Date(`${payload.eventDate}T00:00:00`);
    // A real calendar day only: `2026-02-30` would roll over to 2 March.
    const [y, m, d] = payload.eventDate.split('-').map(Number);
    if (parsed.getFullYear() === y && parsed.getMonth() + 1 === m && parsed.getDate() === d)
      date = LATEST_DATE_FORMAT.format(parsed);
  }
  return {
    name,
    date,
    // The same cleaning publishedOrgName (core/publicResults.js) applies; imported from orgLabel so the
    // landing bundle does not statically pull in the Supabase client.
    org: cleanOrgName(payload.org_name) || null,
    href: `/results/?sheet=${encodeURIComponent(row.event_id)}`,
  };
}

function latestRecord(facts) {
  const meta = [facts.org, facts.date].filter(Boolean).join(', ');
  return el('div', { className: 'home-record home-record-latest' }, [
    el('h3', { className: 'home-record-name' }, [
      el('a', { text: facts.name, attrs: { href: facts.href } }),
    ]),
    ...(meta ? [el('p', { className: 'home-record-meta', text: meta })] : []),
  ]);
}

function proofSection() {
  const records = el('div', { className: 'home-records' }, [
    el('div', { className: 'home-record' }, [
      el('h3', { className: 'home-record-name', text: 'Girls Got Drip Vol. 0' }),
      el('p', { className: 'home-record-meta', text: '&Coffee Bandar, June 2026' }),
      body(
        'The first real test, on a single Android tablet. What broke got fixed. What survived became the product.',
      ),
    ]),
  ]);
  const section = el('section', { className: 'home-proof home-wrap' }, [
    el('img', {
      className: 'home-proof-photo',
      attrs: {
        src: '/marketing/hero-event-floor.jpg',
        alt: 'Cuppers at work on a competition floor with a crowd watching',
        loading: 'lazy',
      },
    }),
    el('div', {}, [
      heading('Already trusted at real events.'),
      records,
      textLink('See all published results', '/results/'),
    ]),
  ]);
  return { section, showResult: (facts) => records.prepend(latestRecord(facts)) };
}

// ---- formats ----

// Each format's own shape: three cups with one odd, a bracket, teams meeting, a league table.
const FORMATS = [
  {
    id: 'throwdown',
    name: 'Throwdown',
    text: 'One against one. The judges vote, and the winner moves on.',
    lines: 'M4 10h16v32H4M20 26h14',
    solid: [[41, 26, 6]],
  },
  {
    id: 'cup-taster',
    name: 'Cup Taster',
    text: 'Three cups, one is different. Most correct wins, and time breaks a tie.',
    open: [
      [26, 13, 9],
      [13, 37, 9],
    ],
    solid: [[39, 37, 9]],
  },
  {
    id: 'btc',
    name: 'BTC',
    text: 'Teams meet cup by cup over two rounds, then the top eight play a knockout.',
    lines: 'M4 6h12v12H4M4 34h12v12H4M16 12h12v28H16M28 26h9',
    solid: [[43, 26, 6]],
  },
  {
    id: 'liga-seduh',
    name: 'Liga Seduh',
    text: 'A league in rounds, with live standings and a judged final.',
    lines: 'M6 10h40M6 26h28M6 42h18',
    soon: true,
  },
];

function formatShape({ lines, open = [], solid = [] }) {
  const svg = svgEl('svg', {
    class: 'home-format-shape',
    viewBox: '0 0 52 52',
    'aria-hidden': 'true',
  });
  const circle = ([cx, cy, r], className) => svgEl('circle', { cx, cy, r, class: className });
  if (lines) svg.append(svgEl('path', { d: lines }));
  svg.append(
    ...open.map((at) => circle(at, 'home-format-open')),
    ...solid.map((at) => circle(at, 'home-format-solid')),
  );
  return svg;
}

function formatsSection() {
  return el('section', { className: 'home-section home-wrap', id: 'formats' }, [
    heading('Pick the format. It knows the rules.'),
    el(
      'ul',
      { className: 'home-formats' },
      FORMATS.map((format) =>
        el('li', { className: `home-format${format.soon ? ' home-format-soon' : ''}` }, [
          formatShape(format),
          el('h3', { className: 'home-format-name' }, [
            format.soon
              ? document.createTextNode(format.name)
              : el('a', { text: format.name, attrs: { href: `/tour/#${format.id}` } }),
          ]),
          body(format.text),
          el('p', {
            className: 'home-format-note',
            text: format.soon ? 'Coming next' : 'Ready to run',
          }),
        ]),
      ),
    ),
  ]);
}

// ---- prices and the free tools ----

// Names and prices are pricingContent.js's; the sentences are this page's own short version of the same facts.
const PRICE_NOTES = {
  community:
    'Up to 8 competitors, and one active event at a time. The podium is published to the public archive when the event ends.',
  'per-event':
    'One event, in the format you choose, branded, with PDF reports. Pay once, run your event, done.',
  annual: 'Events all year. Every format and feature, with no competitor limit.',
};

function pricingSection() {
  return el('section', { className: 'home-section home-wrap', id: 'pricing' }, [
    heading('Start free. Pay when the event grows.'),
    el(
      'div',
      { className: 'home-prices' },
      TIERS.map((tier) =>
        el('div', { className: 'home-price' }, [
          el('h3', { className: 'home-price-name', text: tier.name }),
          el('p', {}, [
            el('span', { className: 'home-price-amount tabular-nums', text: tier.price }),
            ...(tier.suffix
              ? [el('span', { className: 'home-price-suffix', text: ` ${tier.suffix}` })]
              : []),
          ]),
          body(PRICE_NOTES[tier.id]),
        ]),
      ),
    ),
    el('div', { className: 'home-title-actions' }, [
      requestAccess(),
      textLink('Compare what each tier includes', '/pricing/'),
    ]),
    el('div', { className: 'home-tools panel' }, [
      el('h3', { className: 'home-price-name', text: 'Free community tools' }),
      body('A brew timer, a brew planner, a random selector and Guess the Bean. No event needed.'),
      textLink('Open the tools', '/community/'),
    ]),
  ]);
}

// The Night pill, saved with the same choice as the rest of the site and applied to the whole document.
function nightPill() {
  const doc = document.documentElement;
  return buildSurfaceSwitch({
    target: doc,
    initial: initConsoleSurface(),
    onChange: (surface) => applyConsoleSurface(doc, surface),
  });
}

/**
 * `loadLatest` resolves the newest public_results row or null; `loadLive` resolves `{ rows, total }` from
 * core/publicLiveNow.js; `loadDiscovery` resolves true when Seduh ID search is open. All optional: without them the page
 * makes no request at all (tests, the build-time prerender), and a slow, failed, empty or malformed answer from any of
 * them changes nothing.
 */
export function mountLandingScreen(root, { loadLatest, loadLive, loadDiscovery } = {}) {
  const status = buildStatusLine();
  const header = buildPublicHeader({ onField: true, active: 'home', surfaceSwitch: nightPill() });
  const opening = buildOpening(status.node, header);
  const proof = proofSection();
  const main = el('main', {}, [opening.band, proof.section, formatsSection(), pricingSection()]);
  const page = el('div', { className: 'home-page' }, [
    main,
    buildPublicFooter({ companionHref: '/community/', companionText: 'Community Tools →' }),
  ]);
  root.replaceChildren(page);
  opening.start();

  const whenLoaded = (load, use) => {
    load?.().then(
      (answer) => {
        if (root.contains(page)) use(answer);
      },
      () => {},
    );
  };
  whenLoaded(loadLatest, (row) => {
    const facts = latestEventFacts(row);
    if (!facts) return;
    status.showResult(facts);
    proof.showResult(facts);
  });
  whenLoaded(loadLive, (answer) => status.showLive(answer ?? { rows: [], total: 0 }));
  whenLoaded(loadDiscovery, (open) => {
    if (open !== true) return;
    const find = findSection();
    opening.band.after(find.section);
    addFindLink(header, { onOpen: find.open });
  });
}
