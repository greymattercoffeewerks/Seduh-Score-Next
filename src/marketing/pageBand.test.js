import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askDiscoveryOpen, buildPageBand } from './pageBand.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('buildPageBand', () => {
  beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute('data-surface');
    localStorage.clear();
  });

  it('holds the header with the current page marked, the page name, its line, then the page content', () => {
    const child = document.createElement('section');
    const band = buildPageBand({
      active: 'results',
      title: 'Name',
      titleId: 'the-title',
      intro: 'One line.',
      children: [child],
    });
    expect(band.getAttribute('data-surface')).toBe('field');
    expect(band.querySelector('[aria-current="page"]').textContent).toBe('Results');
    expect(band.querySelector('h1#the-title').textContent).toBe('Name');
    expect(band.querySelector('.site-band-intro').textContent).toBe('One line.');
    expect(band.lastElementChild).toBe(child);
  });

  it('is only the header when a page has no title for it', () => {
    const band = buildPageBand({ active: 'results' });
    expect(band.querySelector('h1')).toBeNull();
    expect(band.querySelector('.public-header')).not.toBeNull();
  });

  it('turns the whole document to night from its own pill', () => {
    const band = buildPageBand({ active: 'results', title: 'Name' });
    band.querySelector('[role="switch"]').click();
    expect(document.documentElement.getAttribute('data-surface')).toBe('stage');
  });

  it('offers the competitor search only when the database says it is open', async () => {
    const closed = buildPageBand({ active: 'results', askDiscovery: async () => false });
    const open = buildPageBand({ active: 'results', askDiscovery: async () => true });
    expect(open.querySelector('.public-header-find')).toBeNull();
    await settle();
    expect(closed.querySelector('.public-header-find')).toBeNull();
    expect(open.querySelector('.public-header-find').getAttribute('href')).toBe('/id/');
  });

  it('never asks during the build-time prerender', async () => {
    expect(await askDiscoveryOpen()).toBe(false);
  });
});

// Every sub page stands alone as an HTML entry: without these three the band paints unstyled, or in the wrong theme first.
it.each(['about', 'contact', 'privacy', 'terms', 'neutrality', 'start', 'pricing'])(
  '%s/ loads the theme and the band before painting',
  (page) => {
    const head = readFileSync(`${page}/index.html`, 'utf8').split('</head>')[0];
    expect(head).toContain('src="/theme-init.js"');
    expect(head).toContain('/src/core/consoleSurface.css');
    expect(head).toContain('/src/marketing/pageBand.css');
  },
);
