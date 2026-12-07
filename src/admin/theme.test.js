import { describe, it, expect, beforeEach } from 'vitest';
import {
  safeSession,
  readSurface,
  applySurface,
  saveSurface,
  initSurface,
  SURFACE_KEY,
} from './theme.js';
import { themeButton } from './themeButton.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

describe('theme', () => {
  let root;
  beforeEach(() => {
    root = document.createElement('html');
  });
  it('follows the system until a choice is kept, and a kept choice wins', () => {
    expect(readSurface(memory(), true)).toBe('stage');
    expect(readSurface(memory(), false)).toBe('paper');
    const store = memory();
    saveSurface(store, 'paper');
    expect(readSurface(store, true)).toBe('paper');
    store.setItem(SURFACE_KEY, 'junk');
    expect(readSurface(store, true)).toBe('stage');
  });
  it('a store that throws means "follow the system", never an error', () => {
    const broken = {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    };
    expect(readSurface(broken, true)).toBe('stage');
    expect(() => saveSurface(broken, 'paper')).not.toThrow();
  });
  it('a browser that blocks storage entirely (the property throws) is "follow the system"', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('SecurityError');
      },
    });
    try {
      expect(safeSession()).toBeNull();
      expect(initSurface(root, undefined, true)).toBe('stage');
    } finally {
      if (real) Object.defineProperty(window, 'sessionStorage', real);
    }
  });
  it('sets data-surface on the root', () => {
    expect(initSurface(root, memory(), true)).toBe('stage');
    expect(root.getAttribute('data-surface')).toBe('stage');
    applySurface(root, 'whatever');
    expect(root.getAttribute('data-surface')).toBe('paper');
  });
  it('the button flips it, keeps it in sessionStorage terms, and reports the state', () => {
    const store = memory();
    applySurface(root, 'paper');
    const button = themeButton({ root, storage: store });
    expect(button.getAttribute('aria-label')).toBe('Dark mode');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    button.click();
    expect(root.getAttribute('data-surface')).toBe('stage');
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(store.getItem(SURFACE_KEY)).toBe('stage');
    button.click();
    expect(root.getAttribute('data-surface')).toBe('paper');
  });
  it('never touches localStorage (spec D-A15)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    for (const f of ['theme.js', 'themeButton.js', 'search.js', 'mfaRing.js']) {
      const code = readFileSync(join(process.cwd(), 'src', 'admin', f), 'utf8').replace(
        /^\s*\/\/.*$/gm,
        '',
      );
      expect(code).not.toMatch(/localStorage/);
    }
  });
});
