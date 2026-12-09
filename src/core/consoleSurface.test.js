// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  SURFACE_KEY,
  applyConsoleSurface,
  buildSurfaceSwitch,
  readStoredSurface,
  resolvePublicSurface,
  restoreSurface,
  writeSurfacePreference,
} from './consoleSurface.js';

function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v) };
}
const blocked = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
};

describe('console surface', () => {
  it('defaults to day, reads night, and treats junk as day', () => {
    expect(readStoredSurface(memoryStorage())).toBeNull();
    expect(readStoredSurface(memoryStorage({ [SURFACE_KEY]: 'night' }))).toBe('night');
    expect(readStoredSurface(memoryStorage({ [SURFACE_KEY]: 'purple' }))).toBeNull();
  });

  it('works with storage that throws', () => {
    expect(readStoredSurface(blocked)).toBeNull();
    expect(() => writeSurfacePreference('night', blocked)).not.toThrow();
  });

  it('night sets data-surface=stage, day clears it, restore puts back what was there', () => {
    const node = document.createElement('div');
    expect(applyConsoleSurface(node, 'night')).toBeNull();
    expect(node.getAttribute('data-surface')).toBe('stage');
    const previous = applyConsoleSurface(node, 'day');
    expect(previous).toBe('stage');
    expect(node.hasAttribute('data-surface')).toBe(false);
    restoreSurface(node, 'stage');
    expect(node.getAttribute('data-surface')).toBe('stage');
    restoreSurface(node, null);
    expect(node.hasAttribute('data-surface')).toBe(false);
  });

  it('the switch toggles aria-checked, the node and the stored choice, even with storage blocked', () => {
    const node = document.createElement('div');
    const storage = memoryStorage();
    const onChange = vi.fn();
    const button = buildSurfaceSwitch({ target: node, initial: 'day', onChange, storage });
    expect(button.getAttribute('aria-checked')).toBe('false');
    button.click();
    expect(button.getAttribute('aria-checked')).toBe('true');
    expect(node.getAttribute('data-surface')).toBe('stage');
    expect(storage.getItem(SURFACE_KEY)).toBe('night');
    expect(onChange).toHaveBeenCalledWith('night');
    const b2 = buildSurfaceSwitch({ target: node, initial: 'night', storage: blocked });
    expect(() => b2.click()).not.toThrow();
    expect(node.hasAttribute('data-surface')).toBe(false);
    expect(b2.getAttribute('aria-checked')).toBe('false');
    expect(b2.getAttribute('aria-label')).toBe('Night mode');
  });
});

describe('the switch after the theme changed elsewhere', () => {
  it('one tap flips what the page shows now, even though the button was drawn before the change', () => {
    const node = document.createElement('div');
    const button = buildSurfaceSwitch({ target: node, initial: 'day', storage: memoryStorage() });
    node.setAttribute('data-surface', 'stage'); // night was switched on elsewhere (another switch, another tab)
    button.click();
    expect(node.hasAttribute('data-surface')).toBe(false);
    expect(button.getAttribute('aria-checked')).toBe('false');
  });
});

describe('the surface for a public page', () => {
  const dark = () => ({ matches: true });
  const light = () => ({ matches: false });
  it("uses the device's own choice first, then its colour scheme, then day", () => {
    expect(readStoredSurface(memoryStorage())).toBeNull();
    expect(resolvePublicSurface(memoryStorage({ [SURFACE_KEY]: 'day' }), dark)).toBe('day');
    expect(resolvePublicSurface(memoryStorage({ [SURFACE_KEY]: 'night' }), light)).toBe('night');
    expect(resolvePublicSurface(memoryStorage(), dark)).toBe('night');
    expect(resolvePublicSurface(memoryStorage(), light)).toBe('day');
    expect(resolvePublicSurface(blocked, undefined)).toBe('day');
    expect(
      resolvePublicSurface(memoryStorage(), () => {
        throw new Error('no matchMedia');
      }),
    ).toBe('day');
  });
});
