import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { mountStartSurface } from './startSurface.js';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('seduh.consoleSurface');
});
it('loads the shared theme before painting the access form', () => {
  const html = readFileSync('start/index.html', 'utf8').split('</head>')[0];
  expect(html).toContain('src="/theme-init.js"');
  expect(html).toContain('/src/core/consoleSurface.css');
  expect(readFileSync('src/marketing/startMain.js', 'utf8')).toContain('mountStartSurface(');
});
it.each(['night', 'day'])('respects saved %s over the system and restores on unmount', (mode) => {
  const scheme = {
    matches: mode === 'day',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal('matchMedia', () => scheme);
  localStorage.setItem('seduh.consoleSurface', mode);
  const root = document.documentElement;
  const before = root.getAttribute('data-surface');
  const hero = document.createElement('div');
  const dispose = mountStartSurface(hero);
  const toggle = hero.querySelector('[role=switch]');
  expect(hero.querySelectorAll('button')).toHaveLength(1);
  expect(root.dataset.surface).toBe(mode === 'night' ? 'stage' : undefined);
  expect(toggle.getAttribute('aria-checked')).toBe(String(mode === 'night'));
  toggle.click();
  scheme.addEventListener.mock.calls[0][1]();
  expect(root.dataset.surface).toBe(mode === 'day' ? 'stage' : undefined);
  expect(localStorage.getItem('seduh.consoleSurface')).toBe(mode === 'night' ? 'day' : 'night');
  dispose();
  expect(hero.children).toHaveLength(0);
  expect(root.getAttribute('data-surface')).toBe(before);
  expect(scheme.removeEventListener).toHaveBeenCalledWith(
    'change',
    scheme.addEventListener.mock.calls[0][1],
  );
});
