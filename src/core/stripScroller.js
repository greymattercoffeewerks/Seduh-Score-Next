// A horizontally scrolling row of cards with a fade and an arrow where more cards sit off the edge, instead of a
// scroll bar (the bar is hidden). The fade shows only on a side that has more, so the last card is never faded for
// nothing. The arrows are real buttons (keyboard and screen reader), the row itself stays keyboard-scrollable.
// Format-agnostic: the caller supplies the cards and a label. Used by the Results "Earlier" strip.
import { el } from './dom.js';

/**
 * @param {{ cards: HTMLElement[], label: string }} options
 * @returns {HTMLElement}
 */
export function buildStripScroller({ cards, label }) {
  const track = el(
    'div',
    { className: 'strip-track', attrs: { tabindex: '0', role: 'group', 'aria-label': label } },
    cards,
  );
  const prev = el('button', {
    className: 'strip-arrow strip-arrow-prev',
    text: '←',
    attrs: { type: 'button', 'aria-label': `Scroll ${label} back` },
  });
  const next = el('button', {
    className: 'strip-arrow strip-arrow-next',
    text: '→',
    attrs: { type: 'button', 'aria-label': `Scroll ${label} forward` },
  });
  const wrap = el('div', { className: 'strip' }, [track, prev, next]);

  function update() {
    const max = track.scrollWidth - track.clientWidth;
    wrap.classList.toggle('has-more-start', track.scrollLeft > 1);
    wrap.classList.toggle('has-more-end', track.scrollLeft < max - 1);
    // An arrow that hides while it has focus would drop a keyboard user onto the page body: hand focus to the row.
    for (const arrow of [prev, next]) {
      if (document.activeElement === arrow && getComputedStyle(arrow).display === 'none')
        track.focus();
    }
  }
  const step = (dir) => () => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    track.scrollBy({ left: dir * track.clientWidth * 0.8, behavior: reduce ? 'auto' : 'smooth' });
  };
  prev.addEventListener('click', step(-1));
  next.addEventListener('click', step(1));
  track.addEventListener('scroll', update, { passive: true });
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(update).observe(track);
  // Layout is not known until the strip is in the page.
  queueMicrotask(update);
  return wrap;
}
