// A row of filter chips ("All", then one per group) that hides the page's own elements by a value they carry. The page
// marks what a chip can hide with `data-chip="<value>"` (a table group, a column cell, a card); an element with no
// `data-chip` is never hidden. Chips are real buttons with aria-pressed, one pressed at a time, "All" first. The hidden
// state is its own attribute (`data-chip-hidden`), so a search box that sets `hidden` on the same element cannot undo it.
// Format-agnostic. Used by the Formats and Pricing indexes.
import { el } from './dom.js';

/** Marks which side of a sideways `row` has more, on its `.filter-bar-wrap`, so the fade shows only there. */
export function watchEdges(wrap, row) {
  function update() {
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle('has-more-start', row.scrollLeft > 1);
    wrap.classList.toggle('has-more-end', row.scrollLeft < max - 1);
  }
  row.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(update).observe(row);
  queueMicrotask(update);
}

/**
 * @param {{ scope: HTMLElement, label: string, chips: { value: string, label: string }[], allLabel?: string }} options
 * @returns {HTMLElement}
 */
export function buildChipFilter({ scope, label, chips, allLabel = 'All' }) {
  const all = [{ value: '', label: allLabel }, ...chips];
  const buttons = all.map((chip) =>
    el('button', {
      className: 'filter-option tag',
      text: chip.label,
      attrs: { type: 'button', 'aria-pressed': chip.value === '' ? 'true' : 'false' },
    }),
  );

  function select(value) {
    all.forEach((chip, i) => buttons[i].setAttribute('aria-pressed', String(chip.value === value)));
    for (const node of scope.querySelectorAll('[data-chip]')) {
      const hide = value !== '' && !node.dataset.chip.split(' ').includes(value);
      if (hide) node.setAttribute('data-chip-hidden', '');
      else node.removeAttribute('data-chip-hidden');
    }
    // A search box over the same rows recounts what is still visible (core/tableSearch.js listens for this).
    document.dispatchEvent(new CustomEvent('chipfilterchange'));
  }
  buttons.forEach((button, i) => button.addEventListener('click', () => select(all[i].value)));

  const bar = el(
    'div',
    { className: 'filter-bar', attrs: { role: 'group', 'aria-label': label } },
    buttons,
  );
  // On a phone the chips are one sideways row (no scroll bar); a fade marks the side that has more.
  const wrap = el('div', { className: 'filter-bar-wrap' }, [bar]);
  watchEdges(wrap, bar);
  // A focused chip scrolls into view, so a keyboard user never loses it off the edge.
  bar.addEventListener('focusin', (event) =>
    event.target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }),
  );
  return wrap;
}
