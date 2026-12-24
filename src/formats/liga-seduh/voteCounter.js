// The vote-entry control: votes are counted PER CUP. One big button per cup adds a vote, a small "minus" takes one back,
// and a line says "2 of 3 votes in". One row at 360px: a long name is shortened on the button (and spoken in full).
// Pure DOM, no network: the screen passes `onSet(cupId, newCount, { total, need, what })` and decides what to do (queue a
// write). The third argument is the running total AFTER the tap, so the screen can say "2 of 3 votes in" aloud.
import { el } from '../../core/dom.js';

// A long name becomes first name + initial of the second, then is cut, so three equal buttons fit one row. The vote tile
// allows eight characters (wide letters such as "Muhammad" fill a 360px tile at nine) and also ends a too-long name with
// an ellipsis; sentences elsewhere keep the longer default.
export const TILE_NAME_MAX = 8;
export function shortName(name, max = 9) {
  const n = String(name ?? '').trim();
  if (n.length <= max) return n;
  const [first, second] = n.split(/\s+/);
  const s = second ? `${first} ${second[0]}.` : first;
  return s.length <= max ? s : `${s.slice(0, max - 1)}\u2026`;
}

// Two cups in ONE match must never read the same on a button, because a vote then goes to the wrong cup. A shortened name
// is "close" to another label when the two are equal, or when one is a cut-off (ends in an ellipsis) of the other: "Muhammad"
// and "Muhamma\u2026" (from "Muhammad Abdurrahman") look alike on a small phone. Close labels are lengthened together: first
// name + the second name's initial, then more letters of the second name, then the whole name, and last a number. Every
// label is a pure function of the names in the match, so the same names always give the same tiles, whatever the font.
const bare = (label) => label.replace(/\u2026$/, '').toLowerCase();
function close(a, b) {
  const [x, y] = [bare(a), bare(b)];
  if (a === b) return true;
  return (a.endsWith('\u2026') && y.startsWith(x)) || (b.endsWith('\u2026') && x.startsWith(y));
}
function lengthened(name, level) {
  const n = String(name ?? '').trim();
  const [first, ...rest] = n.split(/\s+/);
  const second = rest[0];
  if (!second) return n;
  if (level === 1) return `${first} ${second[0]}.`;
  if (level >= 2 && level - 1 <= second.length)
    return `${first} ${second.slice(0, level - 1)}${level - 1 < second.length ? '\u2026' : ''}`;
  return n;
}
export function tileLabels(names, max = TILE_NAME_MAX) {
  const labels = names.map((n) => shortName(n, max));
  const clashes = (i) => labels.some((l, j) => j !== i && close(labels[i], l));
  for (let level = 1; level <= 40; level++) {
    const group = labels.map((_, i) => i).filter(clashes);
    if (group.length === 0) return labels;
    for (const i of group) labels[i] = lengthened(names[i], level);
  }
  // identical full names: tell them apart by seat order, keeping the short label so the tile stays small
  // ("Muhammad A. (1)", not the whole name over four lines)
  const seen = {};
  return labels.map((l, i) => {
    const key = bare(l);
    const total = labels.filter((x) => bare(x) === key).length;
    if (total < 2) return l;
    seen[key] = (seen[key] ?? 0) + 1;
    const one = /\s/.test(String(names[i]).trim())
      ? lengthened(names[i], 1)
      : shortName(names[i], max);
    return `${one} (${seen[key]})`;
  });
}

export function renderVoteCounter({
  idPrefix,
  cups,
  counts,
  need,
  what = 'votes',
  disabled = false,
  onSet,
}) {
  // Only the cups on show count towards the total: a stale count for a cup that left the pool must not fill the counter.
  const total = cups.reduce((n, cup) => n + (counts[cup.id] ?? 0), 0);
  const full = total >= need;
  const labels = tileLabels(cups.map((c) => c.name));
  const row = el('div', { className: 'liga-cols', attrs: { style: `--n:${cups.length}` } });
  for (const [idx, cup] of cups.entries()) {
    const n = counts[cup.id] ?? 0;
    const add = el(
      'button',
      {
        className: 'liga-cup',
        attrs: {
          type: 'button',
          'data-cup': cup.id,
          'data-focus-key': `${idPrefix}-add-${cup.id}`,
          'aria-label': `${labels[idx]}: add a vote for ${cup.name}. ${n} so far.`,
          ...(full || disabled ? { 'aria-disabled': 'true' } : {}),
        },
      },
      [
        el('span', { className: 'liga-cup-name', text: labels[idx] }),
        el('span', {
          className: 'liga-cup-count',
          text: String(n),
          attrs: { 'aria-hidden': 'true' },
        }),
      ],
    );
    add.addEventListener('click', () => {
      if (full || disabled) return;
      onSet(cup.id, n + 1, { total: total + 1, need, what });
    });
    const less = el('button', {
      className: 'btn btn-outline tap-target liga-less',
      text: '\u2212 1',
      attrs: {
        type: 'button',
        'data-focus-key': `${idPrefix}-less-${cup.id}`,
        'aria-label': `Take a vote back from ${cup.name}`,
        ...(n === 0 || disabled ? { 'aria-disabled': 'true' } : {}),
      },
    });
    less.addEventListener('click', () => {
      if (n === 0 || disabled) return;
      onSet(cup.id, n - 1, { total: total - 1, need, what });
    });
    row.append(el('div', { className: 'liga-cupcol' }, [add, less]));
  }
  // Announced by the screen's own live region (this node is rebuilt on every render, which a screen reader does not announce).
  const progress = el('div', { className: 'liga-progress' });
  progress.append(el('b', { text: `${total} of ${need}` }), ` ${what} in`);
  return el('div', { className: 'liga-counter' }, [row, progress]);
}
