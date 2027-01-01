// The Sessions motif: a round table seen from above. Three rings and a ring of seats, drawn large behind a page's
// opening band, the way Score's logo arches sit behind its band. It says "people around one thing", which holds for a
// cupping, a tea tasting or a workshop. Decorative: hidden from assistive tech.
import { svgEl } from '../core/dom.js';

const CENTRE = 320;
const RINGS = [96, 176, 256];
const SEAT_RING = 176;

// seats: how many dots sit on the middle ring. `lit` of them are filled (a guest has joined).
export function buildTable(seats = 12, lit = 0) {
  const svg = svgEl('svg', {
    viewBox: '0 0 640 640',
    class: 'table-motif',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  for (const r of RINGS) svg.append(svgEl('circle', { cx: CENTRE, cy: CENTRE, r }));
  for (let i = 0; i < seats; i += 1) {
    const angle = (i / seats) * Math.PI * 2 - Math.PI / 2;
    const seat = svgEl('circle', {
      cx: (CENTRE + SEAT_RING * Math.cos(angle)).toFixed(1),
      cy: (CENTRE + SEAT_RING * Math.sin(angle)).toFixed(1),
      r: 11,
      class: i < lit ? 'seat is-lit' : 'seat',
    });
    seat.style.setProperty('--i', String(i));
    svg.append(seat);
  }
  return svg;
}

// One seat fills when a guest really joins, never on a timer.
export function lightSeat(svg, index) {
  svg.querySelectorAll('.seat')[index]?.classList.add('is-lit');
}
