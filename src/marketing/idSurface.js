// The frame of every Seduh ID page (profile, discovery hub, claim, My Seduh ID): the shared green band (pageBand.js) with
// the header, a place in it for the page's own heading, then the page. They are dark by design, so a visitor who never
// chose sees night; the Night pill in the header saves a choice that every Seduh ID page then follows. It is the same pill
// and the same saved choice as the console (core/consoleSurface.js); only the first-visit default differs.
import { el } from '../core/dom.js';
import {
  applyConsoleSurface,
  buildSurfaceSwitch,
  resolveDarkFirstSurface,
} from '../core/consoleSurface.js';
import { buildPageBand } from './pageBand.js';

/**
 * The page root (class `className`), already in the visitor's surface: the band holding `head`, then `children`.
 * A page that redraws its heading (the claim steps) passes a new one to `setBandHead`; the header stays put.
 */
export function themedPage(className, children, head = null) {
  const page = el('div', { className: `${className} site-page` });
  const initial = resolveDarkFirstSurface();
  applyConsoleSurface(page, initial);
  // The page and the document follow together: the root's tokens colour the page, and <html> colours the body behind it
  // (an iPhone's overscroll bounce and the area under a short page), plus native controls through color-scheme.
  const doc = globalThis.document?.documentElement;
  applyConsoleSurface(doc, initial);
  const pill = buildSurfaceSwitch({
    target: page,
    initial,
    onChange: (surface) => applyConsoleSurface(doc, surface),
  });
  const slot = el('div', { className: 'site-band-slot' }, head ? [head] : []);
  page.append(buildPageBand({ surfaceSwitch: pill, children: [slot] }), ...children);
  return page;
}

export function setBandHead(page, head) {
  page.querySelector('.site-band-slot').replaceChildren(head);
}
