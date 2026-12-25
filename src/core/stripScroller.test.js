import { describe, expect, it } from 'vitest';
import { buildStripScroller } from './stripScroller.js';

function make() {
  const cards = [1, 2, 3].map((n) =>
    Object.assign(document.createElement('a'), { textContent: `Card ${n}` }),
  );
  const strip = buildStripScroller({ cards, label: 'results' });
  document.body.append(strip);
  const track = strip.querySelector('.strip-track');
  return { strip, track };
}
function setLayout(track, { scrollLeft, scrollWidth, clientWidth }) {
  Object.defineProperty(track, 'scrollWidth', { value: scrollWidth, configurable: true });
  Object.defineProperty(track, 'clientWidth', { value: clientWidth, configurable: true });
  track.scrollLeft = scrollLeft;
  track.dispatchEvent(new Event('scroll'));
}

describe('buildStripScroller', () => {
  it('keeps every card and gives the row and both arrows accessible names', () => {
    const { strip, track } = make();
    expect(track.children).toHaveLength(3);
    expect(track.getAttribute('aria-label')).toBe('results');
    expect(strip.querySelector('.strip-arrow-prev').getAttribute('aria-label')).toBe(
      'Scroll results back',
    );
    expect(strip.querySelector('.strip-arrow-next').getAttribute('aria-label')).toBe(
      'Scroll results forward',
    );
  });

  it('marks more cards only on the side that has them', () => {
    const { strip, track } = make();
    setLayout(track, { scrollLeft: 0, scrollWidth: 900, clientWidth: 300 });
    expect(strip.classList.contains('has-more-end')).toBe(true);
    expect(strip.classList.contains('has-more-start')).toBe(false);
    setLayout(track, { scrollLeft: 600, scrollWidth: 900, clientWidth: 300 });
    expect(strip.classList.contains('has-more-end')).toBe(false);
    expect(strip.classList.contains('has-more-start')).toBe(true);
  });

  it('shows no fade when everything fits', () => {
    const { strip, track } = make();
    setLayout(track, { scrollLeft: 0, scrollWidth: 300, clientWidth: 300 });
    expect(strip.className).toBe('strip');
  });
});
