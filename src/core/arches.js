// The logo's three arches, drawn large behind a page's green opening band (`.field-band`, tokens/base.css): the same
// shape as the mark, so the band belongs to Seduh without a second logo. Decorative: hidden from assistive tech.
import { svgEl } from './dom.js';

// Inside out, because the sweep runs in that order.
const ARCH_PATHS = [
  'M492 640a144 144 0 0 1 288 0',
  'M276 640a360 360 0 0 1 720 0',
  'M60 640a576 576 0 0 1 1152 0',
];

export function buildArches() {
  const svg = svgEl('svg', {
    viewBox: '0 0 1272 640',
    class: 'arches',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(...ARCH_PATHS.map((d) => svgEl('path', { d })));
  return svg;
}

// One sweep of light through the arches. Call it when something real happened (a result went out, the connection came
// back), never on a timer. Calling it again mid-sweep restarts it. Under reduced motion the CSS draws nothing and no
// `animationend` arrives, so the class simply stays until the next call, which is harmless.
export function sweepArches(svg) {
  svg.classList.remove('is-sweeping');
  svg.getBoundingClientRect(); // flush, so removing and adding the class restarts the animation
  svg.classList.add('is-sweeping');
  const last = svg.lastElementChild;
  last.addEventListener('animationend', () => svg.classList.remove('is-sweeping'), { once: true });
}
