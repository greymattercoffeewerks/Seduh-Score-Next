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
  const row = el('div', { className: 'liga-cols', attrs: { style: `--n:${cups.length}` } });
  for (const cup of cups) {
    const n = counts[cup.id] ?? 0;
    const add = el(
      'button',
      {
        className: 'liga-cup',
        attrs: {
          type: 'button',
          'data-cup': cup.id,
          'data-focus-key': `${idPrefix}-add-${cup.id}`,
          'aria-label': `${shortName(cup.name, TILE_NAME_MAX)}: add a vote for ${cup.name}. ${n} so far.`,
          ...(full || disabled ? { 'aria-disabled': 'true' } : {}),
        },
      },
      [
        el('span', { className: 'liga-cup-name', text: shortName(cup.name, TILE_NAME_MAX) }),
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
