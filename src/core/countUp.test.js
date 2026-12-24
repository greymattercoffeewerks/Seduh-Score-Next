// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { startCountUp, isWholeNumber, COUNT_CLASS, COUNT_OVERLAY_CLASS } from './countUp.js';

function cell(text) {
  const c = document.createElement('td');
  c.textContent = text;
  document.body.append(c);
  return c;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn) => setTimeout(() => fn(performance.now()), 16));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('countUp', () => {
  it('recognises whole numbers only', () => {
    expect(isWholeNumber('42')).toBe(true);
    expect(isWholeNumber(' -3 ')).toBe(true);
    expect(isWholeNumber('1:23.4')).toBe(false);
    expect(isWholeNumber('4.5')).toBe(false);
    expect(isWholeNumber('')).toBe(false);
  });

  it('declines (so the caller ticks) for non-numbers and for no change', () => {
    expect(startCountUp(cell('1:23.4'), '1:20.0', '1:23.4')).toBe(false);
    expect(startCountUp(cell('7'), '7', '7')).toBe(false);
  });

  it('keeps the true number in the cell the whole time and shows the climb in an aria-hidden overlay', () => {
    const c = cell('44');
    expect(startCountUp(c, '35', '44')).toBe(true);
    const overlay = c.querySelector(`.${COUNT_OVERLAY_CLASS}`);
    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(c.classList.contains(COUNT_CLASS)).toBe(true);
    expect(c.firstChild.textContent).toBe('44'); // the real text node is final from the first moment
    vi.advanceTimersByTime(200);
    const mid = Number(overlay.textContent);
    expect(mid).toBeGreaterThan(35);
    expect(mid).toBeLessThanOrEqual(44);
  });

  it('ends on the real number and removes the overlay', () => {
    const c = cell('44');
    startCountUp(c, '35', '44');
    vi.advanceTimersByTime(700);
    expect(c.querySelector(`.${COUNT_OVERLAY_CLASS}`)).toBeNull();
    expect(c.classList.contains(COUNT_CLASS)).toBe(false);
    expect(c.textContent).toBe('44');
  });

  it('never leaves a score hidden when frames stop (hidden tab): the fail-safe timer ends it', () => {
    vi.stubGlobal('requestAnimationFrame', () => 0); // frames never come
    const c = cell('44');
    startCountUp(c, '35', '44');
    vi.advanceTimersByTime(700);
    expect(c.classList.contains(COUNT_CLASS)).toBe(false);
    expect(c.querySelector(`.${COUNT_OVERLAY_CLASS}`)).toBeNull();
  });

  it('declines when there is no frame loop to draw on', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    expect(startCountUp(cell('9'), '5', '9')).toBe(false);
  });
});
