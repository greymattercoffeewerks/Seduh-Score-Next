// The opening band every public sub page shares (V6, Petrol RON 98): the site header, the page's name and one line about
// it on the green `field` surface, under the logo's arches. A page passes its own first content as `children` (the
// latest winner, the format shapes), so the thing people came for sits in the first screen.
// Styles: pageBand.css. The landing page draws its own, larger opening (landingScreen.js) but shares `nightPill`.
import { buildArches } from '../core/arches.js';
import {
  applyConsoleSurface,
  buildSurfaceSwitch,
  initConsoleSurface,
} from '../core/consoleSurface.js';
import { el } from '../core/dom.js';
import { addFindLink, buildPublicHeader } from './publicHeader.js';

// The Night pill, saved with the same choice as the rest of the site and applied to the whole document.
export function nightPill() {
  const doc = document.documentElement;
  return buildSurfaceSwitch({
    target: doc,
    initial: initConsoleSurface(),
    onChange: (surface) => applyConsoleSurface(doc, surface),
  });
}

// Is Seduh ID search open? The database's own switch, asked once per page and loaded on demand, so the Supabase client
// stays off the critical path. The build-time prerender (jsdom) never asks. Any failure means "not open".
let discoveryAnswer = null;
export function askDiscoveryOpen() {
  if (/jsdom/i.test(window.navigator?.userAgent ?? '')) return Promise.resolve(false);
  discoveryAnswer ??= import('../core/seduhDiscovery.js')
    .then((m) => m.fetchDiscoveryOpen())
    .then(
      (open) => open === true,
      () => false,
    );
  return discoveryAnswer;
}

/**
 * The band's heading: the page's one h1, a line about it, and optionally a small line above (`kicker`: which step this is)
 * and more nodes below (`extra`). `focusable` lets a page move focus to the heading after it redraws.
 */
export function buildBandHead({ title, titleId, intro, kicker, extra = [], focusable = false }) {
  return el(
    'div',
    { className: 'site-wrap site-band-head' },
    [
      kicker ? el('p', { className: 'site-band-kicker', text: kicker }) : null,
      el('h1', {
        className: 'page-title',
        text: title,
        ...(titleId && { id: titleId }),
        ...(focusable && { attrs: { tabindex: '-1' } }),
      }),
      intro ? el('p', { className: 'site-band-intro', text: intro }) : null,
      ...extra,
    ].filter(Boolean),
  );
}

/**
 * @param {{ active?: string, title?: string, titleId?: string, intro?: string, children?: HTMLElement[],
 *   surfaceSwitch?: HTMLElement, askDiscovery?: () => Promise<boolean> }} options
 *   `active` marks the current link in the header. Without a `title` the band is only the header (the results sheet).
 *   `surfaceSwitch` replaces the Night pill on a page with its own first-visit rule (idSurface.js).
 *   `askDiscovery` is for tests; it must never reject.
 */
export function buildPageBand({
  active,
  title,
  titleId,
  intro,
  children = [],
  surfaceSwitch = nightPill(),
  askDiscovery = askDiscoveryOpen,
}) {
  const header = buildPublicHeader({ onField: true, active, surfaceSwitch });
  void askDiscovery().then((open) => {
    if (open) addFindLink(header);
  });
  const head = title ? buildBandHead({ title, titleId, intro }) : null;
  return el('div', { className: 'field-band site-band', attrs: { 'data-surface': 'field' } }, [
    buildArches(),
    header,
    ...(head ? [head] : []),
    ...children,
  ]);
}
