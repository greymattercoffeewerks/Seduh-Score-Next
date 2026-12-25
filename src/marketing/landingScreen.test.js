import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mountLandingScreen } from './landingScreen.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const EVENT_ID = '3f2a1c9e-1b2d-4c3e-8f4a-5b6c7d8e9f01';
const row = (payload, eventId = EVENT_ID) => ({
  event_id: eventId,
  payload,
  published_at: '2026-10-05',
});
const live = (n, over = {}) => ({
  kind: 'live',
  eventName: `Event ${n}`,
  orgName: `Org ${n}`,
  format: 'cup_taster',
  href: `/app/#/live/org-${n}/phone`,
  ...over,
});

function mount(loaders) {
  const root = document.createElement('div');
  mountLandingScreen(root, loaders);
  return root;
}
const news = (root) => root.querySelector('.home-news');

// jsdom has no matchMedia. "Reduced motion" keeps the event-day demo still, so no timer outlives a test.
beforeEach(() => {
  vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce') }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-surface');
});

describe('landing: title and calls to action', () => {
  it('has one h1 and sends both big buttons to /start/', () => {
    const root = mount();
    expect([...root.querySelectorAll('h1')].map((h) => h.textContent)).toEqual([
      'From the first draw to the last result.',
    ]);
    const big = [...root.querySelectorAll('.btn-bevel')];
    expect(big).toHaveLength(2);
    for (const link of big) {
      expect(link.textContent).toBe('Request access');
      expect(link.getAttribute('href')).toBe('/start/');
    }
    expect(root.textContent).not.toMatch(/no account/i);
  });

  it('calls the event day a sample, in the title and on its projector', () => {
    const root = mount();
    expect(root.querySelector('.home-title').textContent).toMatch(/sample/i);
    expect(root.querySelector('.day-projector').textContent).toContain('Sample Throwdown');
  });
});

describe('landing: formats', () => {
  it('links each live format to its own section of the Tour, all four ready to run', () => {
    const root = mount();
    const links = [...root.querySelectorAll('.home-format a')].map((a) => [
      a.textContent,
      a.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Throwdown', '/tour/#throwdown'],
      ['Cup Taster', '/tour/#cup-taster'],
      ['BTC', '/tour/#btc'],
      ['Liga Seduh', '/tour/#liga-seduh'],
    ]);
    const notes = [...root.querySelectorAll('.home-format-note')].map((n) => n.textContent);
    expect(notes).toEqual(Array(4).fill('Ready to run'));
    expect(root.textContent).toContain('four formats');
  });

  it('never calls BTC "BBTC" (the Brunei instance, not the format)', () => {
    expect(mount().textContent).not.toContain('BBTC');
  });
});

describe('landing: pricing', () => {
  it('states each tier as the owner confirmed it, and drops the claims that were not true', () => {
    const root = mount();
    const [community, perEvent, annual] = [...root.querySelectorAll('#pricing .home-price')].map(
      (column) => column.querySelector('.home-body').textContent,
    );
    expect(community).toMatch(/Up to 8 competitors, and one active event at a time/);
    expect(community).toMatch(
      /Cup Taster podium goes to the public archive automatically; in other formats you publish it/,
    );
    expect(community).not.toMatch(/BTC/);
    expect(perEvent).toMatch(/One event, in the format you choose, branded, with PDF reports/);
    expect(annual).toMatch(/Every format and feature, with no competitor limit/);
    const everything = [community, perEvent, annual].join(' ');
    // "branded", never "fully branded": branding is Level 2, not a full theme.
    expect(everything).not.toMatch(/fully branded|unbranded/i);
    expect(everything).not.toMatch(/no account needed|every live format/i);
    expect(everything).not.toMatch(/persistent history|across seasons/i);
  });

  it('leads on to the pricing page', () => {
    expect(mount().querySelector('#pricing a[href="/pricing/"]')).not.toBeNull();
  });
});

describe('landing: day and night', () => {
  afterEach(() => localStorage.clear());

  it('follows the device on a first visit, and the Night pill turns the whole document', () => {
    vi.stubGlobal('matchMedia', (query) => ({ matches: /reduce|dark/.test(query) }));
    const root = mount();
    const html = document.documentElement;
    const pill = root.querySelector('[role="switch"][aria-label="Night mode"]');
    expect(html.getAttribute('data-surface')).toBe('stage');
    expect(pill.getAttribute('aria-checked')).toBe('true');
    pill.click();
    expect(html.hasAttribute('data-surface')).toBe(false);
    expect(pill.getAttribute('aria-checked')).toBe('false');
  });
});

describe('landing: newest published event', () => {
  it('shows name, organiser and date, linked to its sheet, in the status line and above the older event', async () => {
    const root = mount({
      loadLatest: async () =>
        row({
          eventName: 'Grey Matter Cup Taster Competition 2026',
          eventDate: '2026-10-04',
          org_name: 'Grey Matter Coffee Werks',
        }),
    });
    await settle();
    const [first, second] = root.querySelectorAll('.home-record');
    expect(first.querySelector('a').textContent).toBe('Grey Matter Cup Taster Competition 2026');
    expect(first.querySelector('a').getAttribute('href')).toBe(`/results/?sheet=${EVENT_ID}`);
    expect(first.querySelector('.home-record-meta').textContent).toBe(
      'Grey Matter Coffee Werks, 4 October 2026',
    );
    expect(second.textContent).toContain('Girls Got Drip');
    expect(news(root).textContent).toContain(
      'Latest result: Grey Matter Cup Taster Competition 2026 by Grey Matter Coffee Werks',
    );
    expect(news(root).querySelector('a').getAttribute('href')).toBe(`/results/?sheet=${EVENT_ID}`);
    expect(news(root).classList.contains('home-news-live')).toBe(false);
  });

  it('shows no competitor or score, even when the payload carries them', async () => {
    const root = mount({
      loadLatest: async () =>
        row({
          eventName: 'E',
          podium: [{ name: 'Secret Winner', correct: 9 }],
          standings: [{ name: 'Second Placer', correct: 7 }],
        }),
    });
    await settle();
    expect(root.querySelector('.home-record-latest').textContent).toBe('E');
    expect(root.textContent).not.toMatch(/Secret Winner|Second Placer/);
  });

  it.each([
    ['a failed fetch', () => Promise.reject(new Error('boom'))],
    ['an empty archive', async () => null],
    ['a row with no usable name', async () => row({ eventDate: '2026-10-04' })],
    ['a row with a malformed event id', async () => row({ eventName: 'X' }, '"><script>')],
  ])('leaves the page exactly as it was on %s', async (_label, loadLatest) => {
    const before = mount().innerHTML;
    const root = mount({ loadLatest });
    await settle();
    expect(root.innerHTML).toBe(before);
  });

  it.each(['2026-02-30', '2025-02-29', '2026-13-99'])(
    'drops the impossible date %s instead of rolling it over',
    async (eventDate) => {
      const root = mount({ loadLatest: async () => row({ eventName: 'E', eventDate }) });
      await settle();
      expect(root.querySelector('.home-record-latest .home-record-meta')).toBeNull();
    },
  );

  it('renders names as text, never markup', async () => {
    const root = mount({
      loadLatest: async () =>
        row({ eventName: '<img src=x onerror=alert(1)>', org_name: '<b>Org</b>' }),
    });
    await settle();
    const record = root.querySelector('.home-record-latest');
    expect(record.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(record.textContent).toContain('<b>Org</b>');
    expect(record.querySelector('img, b')).toBeNull();
    expect(news(root).querySelector('img, b')).toBeNull();
  });
});

describe('landing: live now', () => {
  it.each([
    ['nothing live', async () => ({ rows: [], total: 0 })],
    ['a failed request', async () => Promise.reject(new Error('down'))],
    ['a malformed answer', async () => null],
    ['only unknown kinds', async () => ({ rows: [live(1, { kind: 'registration' })], total: 1 })],
  ])('leaves the page exactly as it was on %s', async (_label, loadLive) => {
    const before = mount().innerHTML;
    const root = mount({ loadLive });
    await settle();
    expect(root.innerHTML).toBe(before);
  });

  it('names the live event above the header and links to it', async () => {
    const root = mount({ loadLive: async () => ({ rows: [live(1)], total: 1 }) });
    await settle();
    expect(news(root).tagName).toBe('SECTION');
    expect(news(root).getAttribute('aria-label')).toBeTruthy();
    expect(news(root).nextElementSibling.classList.contains('public-header')).toBe(true);
    expect(news(root).classList.contains('home-news-live')).toBe(true);
    expect(news(root).textContent).toContain('Live now: Event 1 by Org 1');
    const link = news(root).querySelector('a');
    expect(link.getAttribute('href')).toBe('/app/#/live/org-1/phone');
    expect(link.getAttribute('aria-label')).toBe('Watch Event 1 by Org 1 live');
    expect(news(root).querySelector('button')).toBeNull();
  });

  it.each([
    ['before', 0, 5],
    ['after', 5, 0],
  ])('keeps live news when the latest result arrives %s it', async (_when, latestMs, liveMs) => {
    const later = (ms, value) => () => new Promise((resolve) => setTimeout(resolve, ms, value));
    const root = mount({
      loadLatest: later(latestMs, row({ eventName: 'Older' })),
      loadLive: later(liveMs, { rows: [live(1)], total: 1 }),
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(news(root).textContent).toContain('Live now: Event 1');
    expect(news(root).textContent).not.toContain('Older');
    expect(root.querySelector('.home-record-latest').textContent).toBe('Older');
  });

  it('shows names as text, never markup', async () => {
    const root = mount({
      loadLive: async () => ({ rows: [live(1, { eventName: '<b>x</b>' })], total: 1 }),
    });
    await settle();
    expect(news(root).querySelector('b')).toBeNull();
    expect(news(root).textContent).toContain('<b>x</b>');
  });

  it('puts the rest behind a "+N more" disclosure', async () => {
    const root = mount({
      loadLive: async () => ({ rows: [live(1), live(2), live(3)], total: 5 }),
    });
    await settle();
    const button = news(root).querySelector('button');
    const panel = news(root).querySelector(`#${button.getAttribute('aria-controls')}`);
    expect(button.textContent).toBe('+4 more');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(panel.hidden).toBe(true);
    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    expect([...panel.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/app/#/live/org-2/phone',
      '/app/#/live/org-3/phone',
    ]);
    expect(panel.textContent).toContain('and 2 more live now');
  });
});

describe('landing: Find a competitor (Seduh ID discovery)', () => {
  it('is absent without a loader, and when the switch is off, failed or malformed', async () => {
    const before = mount().innerHTML;
    for (const loadDiscovery of [
      async () => false,
      async () => Promise.reject(new Error('x')),
      async () => 'true',
      async () => null,
    ]) {
      const root = mount({ loadDiscovery });
      await settle();
      expect(root.innerHTML).toBe(before);
      expect(root.querySelector('a[href="/id/"], .home-find')).toBeNull();
    }
  });

  it('when open: a labelled GET search form to the hub, and a way to it in the bar and the menu', async () => {
    const root = mount({ loadDiscovery: async () => true });
    await settle();
    const form = root.querySelector('.home-find form');
    expect(form.getAttribute('action')).toBe('/id/');
    expect(form.getAttribute('method')).toBe('get');
    expect(form.getAttribute('role')).toBe('search');
    expect(root.querySelector('label[for="home-find-q"]').textContent).toBe('Name, handle or café');
    expect(form.querySelector('input').getAttribute('name')).toBe('q');
    expect(root.querySelector('.home-find h2').textContent).toBe('Find a competitor.');
    expect(root.querySelector('.public-header-find').getAttribute('href')).toBe('/id/');
    expect(root.querySelector('.public-header-find').getAttribute('aria-label')).toBe(
      'Find a competitor',
    );
    expect(root.querySelector('.public-header-mobile-links a[href="/id/"]').textContent).toBe(
      'Find a competitor',
    );
    expect(root.querySelectorAll('.home-find')).toHaveLength(1);
  });

  it.each(['.public-header-find', '.public-header-mobile-links a[href="/id/"]'])(
    'takes the visitor to the search box on this page from %s',
    async (selector) => {
      const root = mount({ loadDiscovery: async () => true });
      document.body.replaceChildren(root);
      await settle();
      const scrolled = vi.fn();
      root.querySelector('.home-find').scrollIntoView = scrolled;
      const menu = root.querySelector('.public-header-toggle');
      if (selector.includes('mobile')) menu.click();
      const click = new MouseEvent('click', { bubbles: true, cancelable: true });
      root.querySelector(selector).dispatchEvent(click);
      expect(click.defaultPrevented).toBe(true);
      expect(scrolled).toHaveBeenCalled();
      expect(menu.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(root.querySelector('.home-find input'));
    },
  );
});
