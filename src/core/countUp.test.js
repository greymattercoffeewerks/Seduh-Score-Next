// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { startCountUp, countableNumber, COUNT_CLASS, COUNT_OVERLAY_CLASS } from './countUp.js';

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
  it('finds the first whole number, and refuses times and decimals', () => {
    expect(countableNumber('42')).toBe(42);
    expect(countableNumber('12 pts')).toBe(12);
    expect(countableNumber('6/8')).toBe(6);
    expect(countableNumber('2 played')).toBe(2);
    expect(countableNumber('1:23.4')).toBeNull();
    expect(countableNumber('4.5')).toBeNull();
    expect(countableNumber('—')).toBeNull();
    expect(countableNumber('')).toBeNull();
  });

  it('counts only the number and leaves the words still', () => {
    const c = cell('12 pts');
    expect(startCountUp(c, '9 pts', '12 pts')).toBe(true);
    const overlay = c.querySelector(`.${COUNT_OVERLAY_CLASS}`);
    expect(overlay.textContent).toBe('9 pts');
    vi.advanceTimersByTime(60);
    expect(overlay.textContent).toMatch(/^\d+ pts$/);
    expect(c.firstChild.textContent).toBe('12 pts');
  });

  it('counts the first number of a fraction and leaves the rest', () => {
    const c = cell('6/8');
    expect(startCountUp(c, '5/8', '6/8')).toBe(true);
    expect(c.querySelector(`.${COUNT_OVERLAY_CLASS}`).textContent).toBe('5/8');
  });

  it('leaves a time, and a cell with markup inside it, to the tick', () => {
    expect(startCountUp(cell('1:23.4'), '1:20.0', '1:23.4')).toBe(false);
    const withMarkup = cell('');
    withMarkup.append(document.createElement('span'));
    expect(startCountUp(withMarkup, '5', '6')).toBe(false);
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

  it('never shows a number outside from..to, even when a frame time is just before the start', () => {
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (fn) => frames.push(fn));
    const c = cell('35 pts');
    startCountUp(c, '0 pts', '35 pts');
    const overlay = c.querySelector(`.${COUNT_OVERLAY_CLASS}`);
    const started = performance.now();
    frames.shift()(started - 40); // the browser's frame time is earlier than the start we read
    expect(overlay.textContent).toBe('0 pts'); // not "-6 pts"
    frames.shift()(started + 100_000); // and a late frame lands exactly on the end, not past it
    expect(c.querySelector(`.${COUNT_OVERLAY_CLASS}`)).toBeNull();
    expect(c.textContent).toBe('35 pts');
  });
});
