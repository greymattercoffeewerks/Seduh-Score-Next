// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { revealChampion, CHAMPION_REVEAL_CLASS } from './stageChampionReveal.js';

function main() {
  const el = document.createElement('main');
  for (const tag of ['p', 'h2', 'p']) el.append(document.createElement(tag));
  return el;
}

afterEach(() => vi.useRealTimers());

describe('revealChampion', () => {
  it('turns the reveal on and leaves the content in place', () => {
    const el = main();
    el.children[1].textContent = 'Kopi Kings';
    expect(revealChampion(el)).toBe(el);
    expect(el.classList.contains(CHAMPION_REVEAL_CLASS)).toBe(true);
    expect(el.children[1].textContent).toBe('Kopi Kings');
  });

  it('turns it off when the last child has finished, so a republish does not replay it', () => {
    const el = main();
    revealChampion(el);
    el.children[0].dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(el.classList.contains(CHAMPION_REVEAL_CLASS)).toBe(true);
    el.lastElementChild.dispatchEvent(new Event('animationend', { bubbles: true }));
    expect(el.classList.contains(CHAMPION_REVEAL_CLASS)).toBe(false);
  });

  it('sets no timers of its own', () => {
    vi.useFakeTimers();
    revealChampion(main());
    expect(vi.getTimerCount()).toBe(0);
  });
});
