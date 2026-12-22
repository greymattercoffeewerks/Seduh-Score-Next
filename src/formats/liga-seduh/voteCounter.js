// The vote-entry control: votes are counted PER CUP. One big button per cup adds a vote, a small "minus" takes one back,
// and a line says "2 of 3 votes in". One row at 360px: a long name is shortened on the button (and spoken in full).
// Pure DOM, no network: the screen passes `onSet(cupId, newCount)` and decides what to do (queue a write).
import { el } from '../../core/dom.js';

const sum = (counts) => Object.values(counts).reduce((a, b) => a + b, 0);

// A long name becomes first name + initial of the second, then is cut, so three equal buttons fit one row.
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
  const total = sum(counts);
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
          'aria-label': `Add a vote for ${cup.name}. ${n} so far.`,
          ...(full || disabled ? { 'aria-disabled': 'true' } : {}),
        },
      },
      [
        el('span', { className: 'liga-cup-name', text: shortName(cup.name) }),
        el('span', {
          className: 'liga-cup-count',
          text: String(n),
          attrs: { 'aria-hidden': 'true' },
        }),
      ],
    );
    add.addEventListener('click', () => {
      if (full || disabled) return;
      onSet(cup.id, n + 1);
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
      onSet(cup.id, n - 1);
    });
    row.append(el('div', { className: 'liga-cupcol' }, [add, less]));
  }
  const progress = el('div', {
    className: 'liga-progress',
    attrs: { role: 'status' },
  });
  progress.append(el('b', { text: `${total} of ${need}` }), ` ${what} in`);
  return el('div', { className: 'liga-counter' }, [row, progress]);
}
