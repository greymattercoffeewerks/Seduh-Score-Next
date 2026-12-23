// Night or day for the organiser console (Petrol: the console at night is `data-surface="stage"`, not a third mode).
// The choice is a per-device convenience kept in localStorage; every read and write is wrapped, because storage can
// be blocked or throw (private window, cleared site data) and the page must work without it. Absent or unreadable
// means day, so nothing changes for anyone who never touches the switch.
// Format-agnostic: it knows a node and two words, nothing about any format.
import { el } from './dom.js';

export const SURFACE_KEY = 'seduh.consoleSurface';

// Reading the `localStorage` property itself can throw (blocked storage), so it is read inside a try.
function safeLocalStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

// 'day' | 'night' when this device has CHOSEN one, null when it never did (or storage throws).
export function readStoredSurface(storage = safeLocalStorage()) {
  try {
    const value = storage?.getItem(SURFACE_KEY);
    return value === 'night' || value === 'day' ? value : null;
  } catch {
    return null;
  }
}

// For a public page whose visitor never met the console's switch: the device's own choice if it made one, else the
// device's colour-scheme setting, else day.
export function resolvePublicSurface(
  storage = safeLocalStorage(),
  matchMedia = globalThis.matchMedia,
) {
  const chosen = readStoredSurface(storage);
  if (chosen) return chosen;
  try {
    return matchMedia?.call(globalThis, '(prefers-color-scheme: dark)')?.matches ? 'night' : 'day';
  } catch {
    return 'day';
  }
}

// For a page that is dark by design (Seduh ID): the device's own choice if it made one, else NIGHT, whatever the device's
// colour scheme says (owner, 23 Dec 2026). A shared link looks as it was designed; the Night pill changes it for good.
export function resolveDarkFirstSurface(storage = safeLocalStorage()) {
  return readStoredSurface(storage) ?? 'night';
}

// Best effort: a failed write only means the choice is not remembered.
export function writeSurfacePreference(surface, storage = safeLocalStorage()) {
  try {
    storage?.setItem(SURFACE_KEY, surface === 'night' ? 'night' : 'day');
  } catch {
    /* not remembered; the switch still works for this visit */
  }
}

// Sets (night) or clears (day) `data-surface` on a node. Returns the node's previous attribute value, so a screen
// can put things back exactly as it found them when it unmounts.
export function applyConsoleSurface(node, surface) {
  if (!node) return null;
  const previous = node.getAttribute('data-surface');
  if (surface === 'night') node.setAttribute('data-surface', 'stage');
  else node.removeAttribute('data-surface');
  return previous;
}

export function restoreSurface(node, previous) {
  if (!node) return;
  if (previous == null) node.removeAttribute('data-surface');
  else node.setAttribute('data-surface', previous);
}

/**
 * DOM. A toggle button: "Night mode", pressed when night. It writes the preference, applies it to `target`, and
 * calls `onChange(surface)`.
 * @param {{ target: HTMLElement, initial?: 'day'|'night', onChange?: Function, storage?: Storage }} options
 */
export function buildSurfaceSwitch({
  target,
  initial = resolvePublicSurface(),
  onChange,
  storage,
}) {
  let current = initial === 'night' ? 'night' : 'day';
  // A compact pill: "Night" and a small track. The state is carried by aria-checked, not by extra words.
  const button = el(
    'button',
    {
      className: 'console-surface-switch',
      attrs: {
        type: 'button',
        role: 'switch',
        'aria-checked': String(current === 'night'),
        'aria-label': 'Night mode',
      },
    },
    [
      el('span', {
        className: 'console-surface-switch-text',
        text: 'Night',
        attrs: { 'aria-hidden': 'true' },
      }),
      el('span', { className: 'console-surface-switch-track', attrs: { 'aria-hidden': 'true' } }, [
        el('span', { className: 'console-surface-switch-thumb' }),
      ]),
    ],
  );
  button.addEventListener('click', () => {
    // The state is read from the page itself, not from a remembered value: the theme may have changed since this
    // button was drawn (the registration switch, another tab, a route change), and a stale value needs two taps.
    current = target?.getAttribute('data-surface') === 'stage' ? 'day' : 'night';
    button.setAttribute('aria-checked', String(current === 'night'));
    writeSurfacePreference(current, storage);
    applyConsoleSurface(target, current);
    onChange?.(current);
  });
  return button;
}

/**
 * The one app-wide rule (see CONVENTIONS.md, "Night mode"): this device's saved choice, else the device's own
 * colour scheme, else day. Applied to <html>, so the canvas, chrome and inherited text all follow. Returns the
 * surface it applied ('day' | 'night'). public/theme-init.js does the same before first paint (no light flash).
 */
export function initConsoleSurface(doc = globalThis.document) {
  const surface = resolvePublicSurface();
  applyConsoleSurface(doc?.documentElement, surface);
  return surface;
}
