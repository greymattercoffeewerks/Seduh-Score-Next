// The concentric rings behind a compact public page header (`.page-hero-compact`, tokens/base.css): seven circles, each
// 1/1.618 the size of the one outside it, plus a centre dot. Weight, tone and dash come from the CSS (nth-child), so this
// only builds the elements. Decorative: hidden from assistive tech.
import { el } from './dom.js';

export const PAGE_HERO_RING_COUNT = 7;

export function buildPageHeroRings() {
  const rings = Array.from({ length: PAGE_HERO_RING_COUNT }, () => el('i'));
  return el('span', { className: 'page-hero-rings', attrs: { 'aria-hidden': 'true' } }, [
    ...rings,
    el('i', { className: 'page-hero-rings-dot' }),
  ]);
}
