// Night or day for the Seduh ID pages (profile, discovery hub, claim, My Seduh ID). They are dark by design, so a visitor who
// never chose sees night; the Night pill in the header saves a choice that every Seduh ID page then follows. It is the same
// pill and the same saved choice as the console (core/consoleSurface.js); only the first-visit default differs.
import { el } from '../core/dom.js';
import {
  applyConsoleSurface,
  buildSurfaceSwitch,
  resolveDarkFirstSurface,
} from '../core/consoleSurface.js';
import { buildPublicHeader } from './publicHeader.js';

/** The page root (class `className`) with the header and `children`, already in the visitor's surface. */
export function themedPage(className, children) {
  const page = el('div', { className });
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
  page.append(buildPublicHeader({ surfaceSwitch: pill }), ...children);
  return page;
}
