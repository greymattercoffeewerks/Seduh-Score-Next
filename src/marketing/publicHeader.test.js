import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildPublicHeader, publicNavItems } from './publicHeader.js';
import { mountLandingScreen } from './landingScreen.js';
import { COUNTRY_HUB_PATH } from '../core/countryPages.js';

function desktopLinks(active) {
  const header = buildPublicHeader({ active });
  return [...header.querySelectorAll('.public-header-links .public-header-link')];
}

describe('buildPublicHeader — active link', () => {
  it.each([
    ['tour', 'Formats'],
    ['pricing', 'Pricing'],
    ['community', 'Community Tools'],
    ['results', 'Results'],
  ])('marks exactly one link, "%s" -> %s, as the current page', (active, label) => {
    const links = desktopLinks(active);
    const current = links.filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current.map((link) => link.textContent)).toEqual([label]);
    // The visual active class and the aria-current attribute never drift apart.
    const styled = links.filter((link) => link.classList.contains('public-header-link-active'));
    expect(styled.map((link) => link.textContent)).toEqual([label]);
  });

  it('marks nothing as the current page for a page that has no nav entry (e.g. a trust page)', () => {
    const links = desktopLinks('trust-about');
    expect(links.filter((link) => link.hasAttribute('aria-current'))).toEqual([]);
    expect(links.filter((link) => link.classList.contains('public-header-link-active'))).toEqual(
      [],
    );
  });

  it.each(['tour', 'pricing', 'community', 'results', 'trust-about'])(
    'links Pricing to the pricing page on every page (%s)',
    (active) => {
      const pricing = desktopLinks(active).filter((link) => link.textContent === 'Pricing');
      expect(pricing).toHaveLength(1);
      expect(pricing[0].getAttribute('href')).toBe('/pricing/');
    },
  );

  it.each(['tour', 'pricing', 'community', 'results', 'trust-about'])(
    'always links to the Results archive, even when it is not the current page (%s)',
    (active) => {
      const results = desktopLinks(active).filter((link) => link.textContent === 'Results');
      expect(results).toHaveLength(1);
      expect(results[0].getAttribute('href')).toBe('/results/');
    },
  );
});

// Every public page's header sends each link to the same place, the landing page included. Formats and Pricing are the full pages, never the landing page's #formats /
// #pricing preview sections, and Org login goes into the console and Request access to /start/, not back to the landing page.
const EXPECTED_NAV = [
  ['Formats', '/tour/'],
  ['Pricing', '/pricing/'],
  ['Community Tools', '/community/'],
  ['Results', '/results/'],
  ['Org login', '/app/'],
];

describe('buildPublicHeader — nav targets', () => {
  it.each(['tour', 'pricing', 'community', 'results', 'trust-about', 'records'])(
    'sends every desktop and mobile link to its page (%s)',
    (active) => {
      const header = buildPublicHeader({ active, countryPagesPublic: false });
      const pairs = (selector) =>
        [...header.querySelectorAll(selector)].map((a) => [a.textContent, a.getAttribute('href')]);
      expect(pairs('.public-header-links .public-header-link')).toEqual(EXPECTED_NAV);
      expect(pairs('.public-header-mobile-links .public-header-link')).toEqual(EXPECTED_NAV);
      const startFree = [...header.querySelectorAll('.public-header-action')].map((a) =>
        a.getAttribute('href'),
      );
      expect(startFree).toEqual(['/start/', '/start/']);
    },
  );

  afterEach(() => vi.unstubAllGlobals());

  it('is the landing page header too: one header, and its buttons are never the chamfered big-button shape', () => {
    // jsdom has no matchMedia; "reduced motion" keeps the landing page's demo still.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const root = document.createElement('div');
    mountLandingScreen(root);
    expect(root.querySelectorAll('.public-header')).toHaveLength(1);
    const pairs = (selector) =>
      [...root.querySelectorAll(selector)].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(pairs('.public-header-links .public-header-link')).toEqual(EXPECTED_NAV);
    expect(pairs('.public-header-mobile-links .public-header-link')).toEqual(EXPECTED_NAV);
    expect(pairs('.public-header-action')).toEqual([
      ['Request access', '/start/'],
      ['Request access', '/start/'],
    ]);
    for (const a of root.querySelectorAll('.public-header-action'))
      expect(a.classList.contains('btn-bevel')).toBe(false);
  });

  it('adds Records before Org login on both headers once the country pages go public', () => {
    const items = publicNavItems({ countryPagesPublic: true }).map((item) => item.text);
    expect(items).toEqual([
      'Formats',
      'Pricing',
      'Community Tools',
      'Results',
      'Records',
      'Org login',
    ]);
    const header = buildPublicHeader({ active: 'records', countryPagesPublic: true });
    const withRecords = [
      ...EXPECTED_NAV.slice(0, 4),
      ['Records', COUNTRY_HUB_PATH],
      EXPECTED_NAV[4],
    ];
    const pairs = (selector) =>
      [...header.querySelectorAll(selector)].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(pairs('.public-header-links .public-header-link')).toEqual(withRecords);
    expect(pairs('.public-header-mobile-links .public-header-link')).toEqual(withRecords);
    const current = header.querySelector('.public-header-links [aria-current="page"]');
    expect(current.textContent).toBe('Records');
  });
});

describe('buildPublicHeader — mobile menu keyboard', () => {
  it('closes the open menu on Escape pressed on the toggle, as the landing nav does', () => {
    const header = buildPublicHeader({ active: 'tour' });
    document.body.replaceChildren(header);
    const toggle = header.querySelector('.public-header-toggle');
    const panel = header.querySelector('.public-header-mobile-panel');
    toggle.click();
    toggle.focus();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel.classList.contains('public-header-mobile-panel-open')).toBe(true);
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel.classList.contains('public-header-mobile-panel-open')).toBe(false);
    expect(document.activeElement).toBe(toggle);
  });

  it('leaves the menu open for other keys on the toggle', () => {
    const header = buildPublicHeader({ active: 'tour' });
    document.body.replaceChildren(header);
    const toggle = header.querySelector('.public-header-toggle');
    toggle.click();
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('buildPublicHeader — the green header stays at the top of the screen', () => {
  let seen;
  let sized;
  let measured;
  const at = (top, intersectionRatio, height = 60) =>
    seen.callback([{ boundingClientRect: { top, height }, intersectionRatio }]);

  function observed(options) {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback, init) {
          seen = { callback, init };
        }
        observe(node) {
          seen.node = node;
        }
      },
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback) {
          sized = callback;
        }
        observe(node) {
          measured = node;
        }
      },
    );
    return buildPublicHeader({ active: 'results', ...options });
  }
  beforeEach(() => {
    seen = undefined;
    sized = undefined;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute('style');
  });

  it('pins the bar once the page has moved under it, and lets go at the top again', () => {
    const header = observed({ onField: true });
    expect(seen.node).toBe(header);
    at(0, 1);
    expect(header.classList.contains('public-header-stuck')).toBe(false);
    at(-1, 0.98);
    expect(header.classList.contains('public-header-stuck')).toBe(true);
    at(-900, 0); // the band has left the screen: still pinned
    expect(header.classList.contains('public-header-stuck')).toBe(true);
    at(0, 1);
    expect(header.classList.contains('public-header-stuck')).toBe(false);
  });

  it('is not pinned while it is hidden, or when it is cut off but still at the top', () => {
    const header = observed({ onField: true });
    at(-1, 0, 0);
    expect(header.classList.contains('public-header-stuck')).toBe(false);
    at(0, 0.9);
    expect(header.classList.contains('public-header-stuck')).toBe(false);
  });

  it('tells the page how tall it is, and scrolls away when large text makes it cover too much', () => {
    const header = observed({ onField: true });
    const height = () => document.documentElement.style.getPropertyValue('--public-header-height');
    const quarter = window.innerHeight / 4;
    // The bar, not the header: the header's own height is held up by the value written here.
    expect(measured).toBe(header.querySelector('.public-header-bar'));
    sized([{ target: { offsetHeight: 60 } }]);
    expect(height()).toBe('60px');
    sized([{ target: { offsetHeight: 0 } }]); // hidden: the last height stands
    expect(height()).toBe('60px');
    sized([{ target: { offsetHeight: quarter + 1 } }]);
    expect(height()).toBe('0px');
    expect(header.classList.contains('public-header-tall')).toBe(true);
    sized([{ target: { offsetHeight: quarter } }]);
    expect(header.classList.contains('public-header-tall')).toBe(false);
  });

  it('watches nothing on the older header, which is sticky by itself', () => {
    observed({ onField: false });
    expect(seen).toBeUndefined();
  });
});
