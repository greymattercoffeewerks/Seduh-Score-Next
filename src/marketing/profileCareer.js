// The career line on a Seduh ID page: every competition the totals count, oldest first, on one gold line that rises for a
// better finish. Dragging (or the arrow keys) moves a marker along it and the words below say what that point is.
//
// The control is a real range input laid over the drawing, so a keyboard and a screen reader get the same thing: each step
// reads out as "Nov 2026, Kiulap Open, 1st". The record below the band holds every entry in full; this adds no facts.
// Positions are percentages, so nothing is measured or redrawn when the page changes size.
import { el, svgEl } from '../core/dom.js';
import { PROVENANCE_SELF, profileProvenanceLabel } from '../core/seduhProfile.js';
import { bestResult, countsInTotals, dateText, ordinal, sortEntries } from './profileFormat.js';

// Heights on the drawing: 1st to 5th each have a row; 6th and below, and a finish nobody recorded, share the lowest.
const LOWEST = 6;
const TOP = 7;
const BOTTOM = 93;
const heightOf = (placing) =>
  TOP + ((BOTTOM - TOP) * (Math.min(placing ?? LOWEST, LOWEST) - 1)) / (LOWEST - 1);

const isPodium = (entry) => entry.placing !== null && entry.placing <= 3;

/** Pure. The entries the line draws, oldest first: competed, counted in the totals, with a year to place them by. */
export function careerEntries(entries) {
  return sortEntries(
    entries.filter((e) => e.kind === 'competed' && e.year && countsInTotals(e)),
  ).reverse();
}

/** Pure. Which points carry a year under them: each year's first, unless it would run into the label before it. */
export function yearMarks(points) {
  const roomFor = Math.ceil((points.length * 40) / 280); // a year needs about 40px; the line is about 280px on a phone
  const marks = [];
  points.forEach((entry, i) => {
    if (i > 0 && points[i - 1].year === entry.year) return;
    const last = marks[marks.length - 1];
    if (!last || i - last.index >= roomFor) marks.push({ index: i, year: entry.year });
  });
  return marks;
}

// Steps, like a bracket: along at one height, then straight up or down to the next.
function linePath(points) {
  let d = `M0 ${heightOf(points[0].placing)}`;
  points.forEach((entry, i) => {
    if (i > 0) d += `H${i}V${heightOf(entry.placing)}`;
  });
  return `${d}H${points.length}`;
}

/** The section, or null with fewer than two competitions (one point is not a line). */
export function buildCareerLine(entries) {
  const points = careerEntries(entries);
  if (points.length < 2) return null;
  const n = points.length;
  const centre = (i) => ((i + 0.5) / n) * 100;

  const line = svgEl('svg', {
    viewBox: `0 0 ${n} 100`,
    preserveAspectRatio: 'none',
    class: 'career-drawing',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  line.append(svgEl('path', { d: linePath(points), class: 'career-stroke' }));

  const place = (node, { left, top }) => {
    if (left !== undefined) node.style.left = `${left}%`;
    if (top !== undefined) node.style.top = `${top}%`;
    return node;
  };
  const rows = [1, 2, 3].map((p) =>
    place(el('span', { className: 'career-row', text: ordinal(p) }), { top: heightOf(p) }),
  );
  const years = yearMarks(points).map(({ index, year }) =>
    place(el('span', { className: 'career-year', text: String(year) }), {
      left: (index / n) * 100,
    }),
  );
  const dots = points.map((entry, i) =>
    place(
      el('span', {
        className: `career-point${isPodium(entry) ? ' is-podium' : ''}`,
      }),
      { left: centre(i), top: heightOf(entry.placing) },
    ),
  );
  const cursor = el('span', { className: 'career-cursor' });

  const placeNode = el('span', { className: 'career-place tabular-nums' });
  const titleNode = el('b', { className: 'career-title' });
  const detailNode = el('span', { className: 'career-detail' });

  const best = points.indexOf(bestResult(points)?.entry);
  const input = el('input', {
    className: 'career-range',
    attrs: {
      type: 'range',
      min: '0',
      max: String(n - 1),
      step: '1',
      'aria-label': 'Move through the competitions',
    },
  });
  input.value = String(best === -1 ? n - 1 : best);

  function draw() {
    const i = Number(input.value);
    const entry = points[i];
    const finish = entry.placing === null ? '' : ordinal(entry.placing);
    dots.forEach((dot, j) => dot.classList.toggle('is-current', j === i));
    place(cursor, { left: centre(i) });
    placeNode.textContent = finish;
    placeNode.hidden = !finish;
    placeNode.classList.toggle('is-podium', isPodium(entry));
    titleNode.textContent = entry.title;
    detailNode.textContent = [
      dateText(entry),
      entry.team ?? entry.organiser,
      entry.provenance === PROVENANCE_SELF ? profileProvenanceLabel(entry.provenance) : null,
    ]
      .filter(Boolean)
      .join(', ');
    input.setAttribute(
      'aria-valuetext',
      [detailNode.textContent, entry.title, finish].filter(Boolean).join(', '),
    );
  }
  input.addEventListener('input', draw);

  // A native range insets its thumb, so near the ends a press lands a point or two off. Read the point from the pointer.
  let pressed = false;
  const follow = (event) => {
    const box = input.getBoundingClientRect();
    if (!box.width) return;
    const i = Math.floor(((event.clientX - box.left) / box.width) * n);
    input.value = String(Math.max(0, Math.min(n - 1, i)));
    draw();
  };
  input.addEventListener('pointerdown', (event) => {
    pressed = true;
    requestAnimationFrame(() => follow(event)); // after the browser has set its own value
  });
  input.addEventListener('pointermove', (event) => {
    if (pressed || event.pointerType === 'mouse') follow(event);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    input.addEventListener(type, (event) => {
      if (type === 'pointerup') follow(event);
      pressed = false;
    });
  }
  draw();

  return el('section', { className: 'career site-wrap', attrs: { 'aria-label': 'Career line' } }, [
    el('div', { className: `career-stage${n > 24 ? ' is-long' : ''}` }, [
      el('div', { className: 'career-plot' }, [
        el('div', { className: 'career-marks', attrs: { 'aria-hidden': 'true' } }, [
          ...rows,
          cursor,
          line,
          ...dots,
        ]),
        input,
      ]),
      el('div', { className: 'career-years', attrs: { 'aria-hidden': 'true' } }, years),
    ]),
    el('p', { className: 'career-pick' }, [placeNode, titleNode, detailNode]),
  ]);
}
