// How many places are taken, drawn the same on the registration form and the event's info page, so the two can never
// disagree. Totals only, never names. One mark per place up to MAX_MARKS, one solid bar above that, no bar when there
// is no limit. "Nearly full" changes the words and their weight, never the colour (gold is for live and won). The bar
// is decoration: the words above it say everything, so it is hidden from assistive tech.
import { el } from './dom.js';

export const MAX_MARKS = 40;

// Pure. What to show for a limit (null = none) and a number taken.
export function placesState(limit, taken) {
  const count = Math.max(Number(taken) || 0, 0);
  if (limit == null) {
    return { kind: 'unlimited', taken: count, text: `${count} registered` };
  }
  const used = Math.min(count, limit);
  const left = limit - used;
  const kind = left === 0 ? 'full' : left <= limit / 4 ? 'low' : 'open';
  const text =
    kind === 'full'
      ? 'Every place is taken'
      : kind === 'low'
        ? `Only ${left} ${left === 1 ? 'place' : 'places'} left`
        : `${left} of ${limit} places left`;
  return { kind, limit, taken: used, left, text };
}

// null when there is nothing worth saying (no count at all, or no limit and nobody yet).
export function buildPlacesBar(limit, taken) {
  if (taken == null) return null;
  const s = placesState(limit, taken);
  if (s.kind === 'unlimited' && s.taken === 0) return null;
  const top = el('p', { className: 'places-top' }, [
    el('span', { className: 'places-words', text: s.text }),
  ]);
  const node = el('div', { className: `places places-${s.kind}` }, [top]);
  if (s.kind === 'unlimited') return node;
  top.appendChild(
    el('span', { className: 'places-count', text: `${s.taken} of ${s.limit} taken` }),
  );
  let bar;
  if (s.limit <= MAX_MARKS) {
    bar = el(
      'div',
      { className: 'places-marks', attrs: { 'aria-hidden': 'true' } },
      Array.from({ length: s.limit }, (_, i) =>
        el('i', { className: i < s.taken ? 'is-taken' : '' }),
      ),
    );
  } else {
    const fill = el('b');
    fill.style.width = `${(s.taken / s.limit) * 100}%`;
    bar = el('div', { className: 'places-solid', attrs: { 'aria-hidden': 'true' } }, [fill]);
  }
  node.appendChild(bar);
  return node;
}
