// The Seduh ID pages are dark by design: a visitor who never chose sees night, even on a light-mode device; the Night pill
// saves a choice that every Seduh ID page then follows.
import { afterEach, describe, expect, it } from 'vitest';
import { resolveDarkFirstSurface, SURFACE_KEY } from '../core/consoleSurface.js';
import { themedPage } from './idSurface.js';

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute('data-surface');
});

describe('Seduh ID night and day', () => {
  it('starts dark when nothing is saved, and follows a saved choice', () => {
    expect(resolveDarkFirstSurface()).toBe('night');
    localStorage.setItem(SURFACE_KEY, 'day');
    expect(resolveDarkFirstSurface()).toBe('day');
  });

  it('draws the page dark with the pill in the header, and the pill flips and saves it', () => {
    const page = themedPage('profile-page', []);
    expect(page.getAttribute('data-surface')).toBe('stage');
    const pill = page.querySelector('header .console-surface-switch');
    expect(pill.getAttribute('aria-checked')).toBe('true');
    pill.click();
    expect(page.hasAttribute('data-surface')).toBe(false);
    expect(localStorage.getItem(SURFACE_KEY)).toBe('day');
    expect(themedPage('claim-page', []).hasAttribute('data-surface')).toBe(false);
  });

  it('keeps <html> in step with the page, so the body behind it is dark too', () => {
    const page = themedPage('profile-page', []);
    expect(document.documentElement.getAttribute('data-surface')).toBe('stage');
    page.querySelector('.console-surface-switch').click();
    expect(document.documentElement.hasAttribute('data-surface')).toBe(false);
  });
});
