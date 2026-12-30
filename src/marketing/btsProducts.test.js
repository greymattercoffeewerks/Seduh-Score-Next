import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mountBtsProducts } from './btsProducts.js';

// The Score / Sessions tabs on /bts/. The real page is loaded, so an edit that breaks the two-panel structure fails
// here. The Sessions panel must stay honest: nothing is live, so it carries no chapter, no Live tag and no cycle.
const PAGE = readFileSync('bts/index.html', 'utf8');

function load(hash = '') {
  const parsed = new DOMParser().parseFromString(PAGE, 'text/html');
  document.body.className = parsed.body.className;
  document.body.innerHTML = parsed.body.innerHTML;
  window.history.replaceState(null, '', `/bts/${hash}`);
  return document.body;
}

describe('Behind the Seduh: Score and Sessions tabs', () => {
  let handle;
  beforeEach(() => {
    handle = null;
  });
  afterEach(() => handle && handle.destroy());

  it('the static page holds both panels, Score first, with Sessions free of chapters and Live tags', () => {
    const root = load();
    const owners = [...root.querySelectorAll('[data-bts-product]')].map(
      (n) => n.dataset.btsProduct,
    );
    expect(new Set(owners)).toEqual(new Set(['score', 'sessions']));
    expect(owners.at(-1)).toBe('sessions');
    const sessions = root.querySelector('[data-bts-product="sessions"]');
    expect(sessions.querySelector('.bts-chapter')).toBeNull();
    expect(sessions.querySelector('.bts-live')).toBeNull();
    expect(sessions.textContent).toMatch(/not live yet/i);
    // The reader and its chapters stay inside Score, so the existing reader tests are unaffected.
    expect(root.querySelector('[data-bts-product="score"] [data-bts-reader]')).not.toBeNull();
    expect(sessions.querySelector('[data-bts-reader]')).toBeNull();
  });

  it('builds a Score / Sessions tablist and opens Score by default', () => {
    const root = load();
    handle = mountBtsProducts(root);
    const tabs = [...root.querySelectorAll('[role="tab"]')];
    expect(tabs.map((t) => t.textContent)).toEqual(['Score', 'Sessions']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    const scoreParts = [...root.querySelectorAll('[data-bts-product="score"]')];
    expect(scoreParts.length).toBeGreaterThan(1);
    expect(scoreParts.every((n) => !n.hidden)).toBe(true);
    expect(root.querySelector('[data-bts-product="sessions"]').hidden).toBe(true);
    expect(root.querySelector('[data-bts-board="sessions"]').hidden).toBe(true);
  });

  it('choosing Sessions swaps the panel and the scoreboard, and sets the address', () => {
    const root = load();
    handle = mountBtsProducts(root);
    root.querySelectorAll('[role="tab"]')[1].click();
    const parts = () => [...root.querySelectorAll('[data-bts-product="score"]')];
    expect(parts().every((n) => n.hidden)).toBe(true);
    expect(root.querySelector('[data-bts-product="sessions"]').hidden).toBe(false);
    expect(root.querySelector('.bts-board:not([data-bts-board])').hidden).toBe(true);
    expect(root.querySelector('[data-bts-board="sessions"]').hidden).toBe(false);
    expect(window.location.hash).toBe('#sessions');
    expect(root.dataset.btsView).toBe('sessions');
    root.querySelectorAll('[role="tab"]')[0].click();
    expect(window.location.hash).toBe('');
    expect(root.dataset.btsView).toBe('score');
    expect(parts().every((n) => !n.hidden)).toBe(true);
  });

  it('opens Sessions from #sessions, and a chapter link leaves it on Score', () => {
    const root = load('#sessions');
    handle = mountBtsProducts(root);
    expect(root.querySelectorAll('[role="tab"]')[1].getAttribute('aria-selected')).toBe('true');
    expect(root.querySelector('[data-bts-product="sessions"]').hidden).toBe(false);
    window.history.replaceState(null, '', '/bts/#ms-muara-liga');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect([...root.querySelectorAll('[data-bts-product="score"]')].every((n) => !n.hidden)).toBe(
      true,
    );
  });

  it('names the first Sessions version as 1.0 Penyaram and says Sessions numbers its own versions', () => {
    const text = load().querySelector('[data-bts-product="sessions"]').textContent;
    expect(text).toMatch(/1\.0, Penyaram/);
    expect(text).toMatch(/own version numbers/);
  });
});
