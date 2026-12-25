// Community is a small public hub, not a format or a router destination. It
// deliberately links out to self-contained tools rather than importing either
// tool's logic or styling; future community gifts can be added as another card.
import { el, svgEl } from '../core/dom.js';
import { COMMUNITY_TOOLS } from './communityTools.js';
import { buildPageHeroRings } from '../core/pageHeroRings.js';
import { buildTablist } from '../core/tablist.js';
import { buildPublicFooter } from '../marketing/publicFooter.js';
import { buildPublicHeader } from '../marketing/publicHeader.js';

function icon(paths, label) {
  const svg = svgEl('svg', {
    viewBox: '0 0 48 48',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2.4',
    'stroke-linecap': 'square',
    'stroke-linejoin': 'miter',
    role: 'img',
    'aria-label': label,
  });
  paths.forEach((attrs) => svg.append(svgEl(attrs.tag, attrs)));
  return svg;
}

function timerInstrument() {
  return icon(
    [
      { tag: 'circle', cx: '24', cy: '26', r: '14' },
      { tag: 'path', d: 'M24 5v7M19 5h10M24 26l8-5M24 26v8' },
      { tag: 'path', d: 'M11 15l-4-4M37 15l4-4' },
    ],
    'Stopwatch',
  );
}

function beanInstrument() {
  return icon(
    [
      { tag: 'path', d: 'M14 10h20l3 30H11z' },
      { tag: 'path', d: 'M17 10V6h14v4M15 18h18' },
      { tag: 'ellipse', cx: '19', cy: '26', rx: '3', ry: '4' },
      { tag: 'ellipse', cx: '27', cy: '31', rx: '3', ry: '4' },
      { tag: 'ellipse', cx: '30', cy: '23', rx: '3', ry: '4' },
    ],
    'Jar of coffee beans',
  );
}

function widgetInstrument() {
  return icon(
    [
      { tag: 'rect', x: '13', y: '5', width: '22', height: '38', rx: '3' },
      { tag: 'rect', x: '17', y: '13', width: '14', height: '11', rx: '1' },
      { tag: 'path', d: 'M20 17h8M20 20h5' },
      { tag: 'circle', cx: '24', cy: '33', r: '2' },
    ],
    'Phone showing the widget on its home screen',
  );
}

function brewerInstrument() {
  return icon(
    [
      { tag: 'path', d: 'M10 8h28M14 8v6h20V8' },
      { tag: 'path', d: 'M18 14v6M30 14v6M24 14v6' },
      { tag: 'path', d: 'M13 24h22l-2 16H15z' },
      { tag: 'path', d: 'M35 28h4a3 3 0 0 1 0 8h-4' },
    ],
    'Batch brewer over a carafe',
  );
}

function selectorInstrument() {
  return icon(
    [
      { tag: 'rect', x: '7', y: '9', width: '34', height: '30' },
      { tag: 'path', d: 'M10 18h28M10 29h28M16 9v30M24 9v30M32 9v30' },
    ],
    'Split-flap display',
  );
}

function bracketInstrument() {
  return icon(
    [
      { tag: 'path', d: 'M6 10h10v8H6zM6 30h10v8H6zM32 20h10v8H32z' },
      { tag: 'path', d: 'M16 14h8v10M16 34h8V24M24 24h8' },
    ],
    'Knockout bracket',
  );
}

const INSTRUMENTS = {
  timer: timerInstrument,
  'guess-the-bean': beanInstrument,
  'guess-the-bean-widget': widgetInstrument,
  'brew-planner': brewerInstrument,
  'random-selector': selectorInstrument,
  'throwdown-planner': bracketInstrument,
};

function buildHero() {
  return el(
    'section',
    {
      className: 'community-hero page-hero page-hero-compact',
      attrs: { 'aria-labelledby': 'community-title' },
    },
    [
      el('div', { className: 'page-hero-grid', attrs: { 'aria-hidden': 'true' } }),
      buildPageHeroRings(),
      el('p', { className: 'page-hero-kicker', text: 'Seduh Score / Community shelf' }),
      el('h1', { id: 'community-title' }, [
        document.createTextNode('Useful on the '),
        el('span', { text: 'day of.' }),
      ]),
      el('p', {
        className: 'page-hero-intro',
        text: 'A growing collection of practical tools for coffee people running things, making things, and bringing a room together. Free, built in Brunei.',
      }),
    ],
  );
}

// The shelf is a rail of tools (left on a wide screen, a row of tabs on a phone) and one detail panel: what the tool
// is, what it needs, a real screenshot of it and the link. The tabs are the shared tablist (core/tablist.js): arrow
// keys move between them, and the address hash (#brew-planner) picks one so a tool can be linked to.
function toolPanel(tool, instrument) {
  return el('div', { className: 'community-detail-body' }, [
    el('p', { className: 'community-card-eyebrow', text: tool.eyebrow }),
    el('h2', { className: 'community-detail-title', text: tool.title }),
    el('p', { className: 'community-detail-copy', text: tool.body }),
    el('p', { className: 'community-tool-meta', text: tool.meta }),
    el(
      'a',
      {
        className: 'community-detail-open action action-primary btn-bevel',
        attrs: { href: tool.href, ...(tool.external ? { rel: 'noopener' } : {}) },
      },
      [document.createTextNode(tool.arrowText ?? 'Open tool →')],
    ),
    tool.shot
      ? el('figure', { className: 'community-shot' }, [
          el('div', { className: 'community-shot-bar', attrs: { 'aria-hidden': 'true' } }, [
            el('i'),
            el('i'),
            el('i'),
            el('span', { text: `seduhscore.com${tool.href}` }),
          ]),
          el('img', {
            attrs: {
              src: tool.shot,
              alt: tool.shotAlt ?? '',
              loading: 'lazy',
              width: '1000',
              height: '489',
            },
          }),
        ])
      : el('div', { className: 'community-shot community-shot-icon icon-frame' }, [
          instrument ?? document.createElement('span'),
        ]),
  ]);
}

function buildShelf() {
  const panel = el('div', { className: 'community-detail panel' });
  const hashId = window.location.hash.slice(1);
  const first = COMMUNITY_TOOLS.find((tool) => tool.id === hashId) ?? COMMUNITY_TOOLS[0];

  function show(id) {
    const tool = COMMUNITY_TOOLS.find((t) => t.id === id) ?? COMMUNITY_TOOLS[0];
    panel.replaceChildren(toolPanel(tool, INSTRUMENTS[tool.id]?.()));
  }

  const { list } = buildTablist({
    idBase: 'community-tool',
    label: 'Community tools',
    tabs: COMMUNITY_TOOLS.map((tool) => ({ id: tool.id, label: tool.title })),
    selected: first.id,
    panel,
    vertical: true,
    onSelect: (id) => {
      show(id);
      if (window.history?.replaceState) window.history.replaceState(null, '', `#${id}`);
    },
  });
  list.classList.add('community-rail');
  // Each tab keeps the tablist's own button and label; the number and the tool's one-line pitch ride along.
  COMMUNITY_TOOLS.forEach((tool, i) => {
    const tab = list.children[i];
    tab.classList.add('community-rail-item');
    // The number and the pitch are for the eye; the tab's name stays the tool's title.
    tab.prepend(
      el('span', {
        className: 'community-rail-ix',
        text: tool.number,
        attrs: { 'aria-hidden': 'true' },
      }),
    );
    tab.append(
      el('span', {
        className: 'community-rail-sub',
        text: tool.eyebrow,
        attrs: { 'aria-hidden': 'true' },
      }),
    );
  });
  show(first.id);
  // On a phone the tabs are one scrolling row: fade its right edge only while more tabs wait there.
  const fade = () =>
    list.classList.toggle('has-more', list.scrollLeft + list.clientWidth < list.scrollWidth - 4);
  list.addEventListener('scroll', fade, { passive: true });
  window.addEventListener('resize', fade);
  // Bring the chosen tab into view in the row (the address can name one past the right edge).
  queueMicrotask(() => {
    list
      .querySelector('[aria-selected="true"]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    fade();
  });
  return el(
    'section',
    { className: 'community-shelf', attrs: { 'aria-label': 'Free community tools' } },
    [el('div', { className: 'community-rail-layout' }, [list, panel])],
  );
}

function buildFuture() {
  return el(
    'section',
    { className: 'community-future', attrs: { 'aria-labelledby': 'future-title' } },
    [
      el('div', { className: 'community-future-index', text: '03' }),
      el('div', { className: 'community-future-copy' }, [
        el('p', { className: 'community-kicker', text: 'More to share' }),
        el('h2', { id: 'future-title', text: 'A home for the useful extras.' }),
        el('p', {
          text: 'As Seduh Score grows, this shelf will make room for downloadable guides, templates and more small tools worth passing around.',
        }),
      ]),
      el(
        'div',
        { className: 'community-future-list', attrs: { 'aria-label': 'Planned additions' } },
        [
          el('span', { text: 'GUIDES' }),
          el('span', { text: 'TEMPLATES' }),
          el('span', { text: 'TOOLS' }),
        ],
      ),
    ],
  );
}

function mountCommunityHub(root) {
  root.replaceChildren(
    el('main', { className: 'community-hub', attrs: { 'data-surface': 'stage' } }, [
      buildPublicHeader({ active: 'community' }),
      buildHero(),
      buildShelf(),
      buildFuture(),
      buildPublicFooter({ companionHref: '/tour/', companionText: 'Take the tour →' }),
    ]),
  );
}

mountCommunityHub(document.querySelector('#app'));
