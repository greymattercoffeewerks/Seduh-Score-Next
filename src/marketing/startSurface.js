import { buildSurfaceSwitch, initConsoleSurface, restoreSurface } from '../core/consoleSurface.js';

// This standalone form has no app shell. Keep the public header on its own dark surface.
export function mountStartSurface(hero) {
  const doc = hero.ownerDocument;
  const target = doc.documentElement;
  const previous = target.getAttribute('data-surface');
  const toggle = buildSurfaceSwitch({ target, initial: initConsoleSurface(doc) });
  hero.prepend(toggle);
  const scheme = doc.defaultView.matchMedia?.('(prefers-color-scheme: dark)');
  function sync() {
    toggle.setAttribute('aria-checked', String(initConsoleSurface(doc) === 'night'));
  }
  scheme?.addEventListener('change', sync);
  return () => {
    scheme?.removeEventListener('change', sync);
    toggle.remove();
    restoreSurface(target, previous);
  };
}
