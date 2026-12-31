// Shared public-site header for standalone marketing surfaces. It intentionally
// stays independent of the landing screen so Tour and Community can share the
// same familiar sticky navigation without importing a whole page.
import { brandLockup, el, svgEl } from '../core/dom.js';
import { COUNTRY_HUB_PATH, COUNTRY_PAGES_PUBLIC } from '../core/countryPages.js';

function menuIcon(close = false) {
  const lines = close
    ? [
        { x1: '1', y1: '1', x2: '15', y2: '15' },
        { x1: '15', y1: '1', x2: '1', y2: '15' },
      ]
    : [
        { x1: '0', y1: '1', x2: '18', y2: '1' },
        { x1: '0', y1: '6', x2: '18', y2: '6' },
        { x1: '0', y1: '11', x2: '18', y2: '11' },
      ];
  const icon = svgEl('svg', {
    class: `public-header-toggle-icon${close ? ' public-header-toggle-icon-close' : ''}`,
    viewBox: close ? '0 0 16 16' : '0 0 18 12',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.6',
    'aria-hidden': 'true',
  });
  lines.forEach((line) => icon.append(svgEl('line', line)));
  return icon;
}

function navLink(text, href, active = false) {
  return el('a', {
    className: `public-header-link${active ? ' public-header-link-active' : ''}`,
    text,
    attrs: active ? { href, 'aria-current': 'page' } : { href },
  });
}

// The one organiser call to action: ask for access. Organisations are invite-only, so "Start free" into the console
// (which only signs people in) was misleading; /start/ is where a new organiser begins (5.8.0).
export const REQUEST_ACCESS_HREF = '/start/';
export const REQUEST_ACCESS_TEXT = 'Request access';
const ORG_LOGIN_HREF = '/app/';

// The one list of public-site nav targets. This header and the landing page's own nav both read it, so Formats,
// Pricing, Org login and Request access go to the same place from every public page (Formats and Pricing are the full
// /tour/ and /pricing/ pages, never the landing page's #formats/#pricing preview sections). `key` is the `active`
// value that marks the link as the current page; Org login has none.
export function publicNavItems({ countryPagesPublic = COUNTRY_PAGES_PUBLIC } = {}) {
  return [
    { key: 'tour', text: 'Formats', href: '/tour/' },
    { key: 'pricing', text: 'Pricing', href: '/pricing/' },
    { key: 'community', text: 'Community Tools', href: '/community/' },
    { key: 'results', text: 'Results', href: '/results/' },
    ...(countryPagesPublic ? [{ key: 'records', text: 'Records', href: COUNTRY_HUB_PATH }] : []),
    { key: null, text: 'Org login', href: ORG_LOGIN_HREF },
  ];
}

function statusLabels(liveNames) {
  return [
    el('span', { className: 'public-header-live' }, [
      el('span', {
        className: 'public-header-live-dot status-live-dot',
        attrs: { 'aria-hidden': 'true' },
      }),
      document.createTextNode(`Live — ${liveNames.join(', ')}`),
    ]),
    el('span', {
      className: 'public-header-secondary',
      text: 'No install · no wifi dependency',
    }),
  ];
}

export const FIND_HREF = '/id/';
export const FIND_TEXT = 'Find a competitor';

// The way into Seduh ID search: a search glyph in the bar (with its words where there is room) and a line in the menu.
// Added after the page has asked the database whether search is open, so a closed search is never advertised.
export function addFindLink(header, { onOpen } = {}) {
  const glyph = svgEl('svg', {
    class: 'public-header-find-icon',
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '2',
    'stroke-linecap': 'round',
    'aria-hidden': 'true',
  });
  glyph.append(
    svgEl('circle', { cx: '10.5', cy: '10.5', r: '6.5' }),
    svgEl('path', { d: 'M15.5 15.5L21 21' }),
  );
  const link = el(
    'a',
    { className: 'public-header-find', attrs: { href: FIND_HREF, 'aria-label': FIND_TEXT } },
    [glyph, el('span', { className: 'public-header-find-text', text: FIND_TEXT })],
  );
  const menuLink = navLink(FIND_TEXT, FIND_HREF);
  (
    header.querySelector('.public-header-surface') ?? header.querySelector('.public-header-toggle')
  ).before(link);
  header.querySelector('.public-header-mobile-links .public-header-action').before(menuLink);
  if (onOpen)
    for (const each of [link, menuLink])
      each.addEventListener('click', (event) => {
        event.preventDefault();
        onOpen();
      });
}

// The V6 header sits inside a band that ends, so `position: sticky` alone would let it leave with the band. Once the
// page has moved under it, `.public-header-stuck` pins the bar to the screen and gives it a fill (publicHeader.css).
// Observers rather than a scroll listener: they go away with the header when a screen is redrawn.
function keepOnScreen(header) {
  const { IntersectionObserver, ResizeObserver } = globalThis;
  if (!IntersectionObserver || !ResizeObserver) return; // the build-time prerender; it still sticks inside its band
  new IntersectionObserver(
    (entries) => {
      const { boundingClientRect, intersectionRatio } = entries.at(-1);
      // A hidden header (a tool presenting full screen) has no box and is never stuck.
      const stuck =
        boundingClientRect.height > 0 && boundingClientRect.top < 0 && intersectionRatio < 1;
      header.classList.toggle('public-header-stuck', stuck);
    },
    { threshold: [0, 1] },
  ).observe(header);
  new ResizeObserver(([{ target }]) => {
    const height = target.offsetHeight;
    if (height === 0) return;
    // Very large text wraps the bar to several rows. Past a quarter of the screen it scrolls away instead of covering
    // what the person is reading.
    const tall = height > window.innerHeight / 4;
    header.classList.toggle('public-header-tall', tall);
    document.documentElement.style.setProperty('--public-header-height', `${tall ? 0 : height}px`);
  }).observe(header.querySelector('.public-header-bar'));
}

// `liveNames`: the live formats the indicator names (the Tour passes its list; other pages keep the default).
// `countryPagesPublic` is for tests; production reads the one switch (core/countryPages.js, spec CP4). While it is off
// the header has no Records link, and nothing public points at the country pages.
export function buildPublicHeader({
  active,
  liveNames = ['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh'],
  countryPagesPublic = COUNTRY_PAGES_PUBLIC,
  surfaceSwitch = null, // the Night pill, for pages that have day and night (Seduh ID); the rest are dark by design
  onField = false, // the V6 header: it opens the page's green band and stays at the top of the screen
}) {
  const links = publicNavItems({ countryPagesPublic }).map((item) =>
    navLink(item.text, item.href, item.key !== null && active === item.key),
  );
  const mobileLinks = links.map((link) => link.cloneNode(true));
  const panelId = `public-header-menu-${active}`;
  const panel = el('div', { className: 'public-header-mobile-panel', id: panelId }, [
    el('div', { className: 'public-header-mobile-links' }, [
      ...mobileLinks,
      el('a', {
        className: 'public-header-action action action-primary',
        text: REQUEST_ACCESS_TEXT,
        attrs: { href: REQUEST_ACCESS_HREF },
      }),
    ]),
  ]);
  const toggle = el(
    'button',
    {
      className: 'public-header-toggle menu-toggle',
      attrs: {
        type: 'button',
        'aria-expanded': 'false',
        'aria-controls': panelId,
        'aria-label': 'Menu',
      },
    },
    [menuIcon(), menuIcon(true)],
  );

  function closeMenu() {
    panel.classList.remove('public-header-mobile-panel-open');
    toggle.classList.remove('public-header-toggle-open');
    toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.addEventListener('click', () => {
    const isOpen = panel.classList.toggle('public-header-mobile-panel-open');
    toggle.classList.toggle('public-header-toggle-open', isOpen);
    toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  });
  // Escape closes the menu from the toggle too (focus stays on it), as the landing nav does.
  toggle.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeMenu();
  });
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      closeMenu();
      toggle.focus();
    }
  });
  // On the panel, not on each link: a page may add a link later (addFindLink).
  panel.addEventListener('click', (event) => {
    if (event.target.closest('a')) closeMenu();
  });

  const header = el(
    'header',
    {
      className: `public-header${onField ? ' public-header-field' : surfaceSwitch ? ' public-header-themed' : ''}`,
      ...(onField && { attrs: { 'data-surface': 'field' } }),
    },
    [
      el(
        'div',
        { className: 'public-header-bar' },
        [
          el(
            'a',
            {
              className: 'public-header-brand',
              attrs: { href: '/', 'aria-label': 'Seduh Score home' },
            },
            [brandLockup()],
          ),
          ...(onField ? [] : statusLabels(liveNames)),
          el('div', { className: 'public-header-desktop' }, [
            el('div', { className: 'public-header-links' }, links),
            el('a', {
              className: 'public-header-action action action-primary',
              text: REQUEST_ACCESS_TEXT,
              attrs: { href: REQUEST_ACCESS_HREF },
            }),
          ]),
          surfaceSwitch ? el('div', { className: 'public-header-surface' }, [surfaceSwitch]) : null,
          toggle,
        ].filter(Boolean),
      ),
      panel,
    ],
  );
  if (onField) keepOnScreen(header);
  return header;
}
