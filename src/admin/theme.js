// Light or dark for the console (spec V6). Dark is the Petrol `stage` surface: the choice is `data-surface` on <html>.
// The default follows the system; a choice is kept in sessionStorage (this tab only, spec D-A15: the console never
// touches localStorage). Every storage call is wrapped: a blocked store means "follow the system", not an error.
export const SURFACE_KEY = 'seduh-admin-surface';

export function readSurface(storage, prefersDark) {
  let saved = null;
  try {
    saved = storage?.getItem(SURFACE_KEY);
  } catch {
    saved = null;
  }
  if (saved === 'stage' || saved === 'paper') return saved;
  return prefersDark ? 'stage' : 'paper';
}

export function applySurface(root, surface) {
  root.setAttribute('data-surface', surface === 'stage' ? 'stage' : 'paper');
}

export function saveSurface(storage, surface) {
  try {
    storage?.setItem(SURFACE_KEY, surface);
  } catch {
    // not kept: it is a convenience
  }
}

// sessionStorage, or null when the browser blocks it (reading the property itself can throw).
export function safeSession() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

// Called once, before the console draws, so even the sign-in screen follows the choice.
export function initSurface(
  root = document.documentElement,
  storage = safeSession(),
  prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches === true,
) {
  const surface = readSurface(storage, prefersDark);
  applySurface(root, surface);
  return surface;
}
