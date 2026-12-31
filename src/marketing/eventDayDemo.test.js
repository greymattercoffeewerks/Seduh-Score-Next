import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { buildEventDay } from './eventDayDemo.js';
import { DAY_END, DAY_START, DROP_FROM, RESTING_MINUTE } from './eventDay.js';

let band;
let day;
const part = (selector) => band.querySelector(selector);
const at = (minute) => {
  const range = part('.day-range');
  range.value = String(minute);
  range.dispatchEvent(new Event('input'));
};
const wifi = () => part('.day-wifi');
const projector = () => part('.day-projector').textContent;
const tablet = () => part('.day-figure-tablet .day-screen').textContent;
const phone = () => part('.day-figure-phone .day-screen').textContent;

function build() {
  band = document.createElement('div');
  day = buildEventDay(band);
  band.append(day.backdrop, day.bracket, day.screens, day.clock);
  document.body.replaceChildren(band);
  // jsdom has no layout; the bracket draws itself only once it has a size.
  Object.defineProperty(day.bracket, 'clientWidth', { value: 320 });
  Object.defineProperty(day.bracket, 'clientHeight', { value: 260 });
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query) => ({ matches: query.includes('reduce') }));
  build();
  day.start();
});
afterEach(() => vi.unstubAllGlobals());

describe('the event-day demo', () => {
  it('rests mid-day and does not move by itself under reduced motion', () => {
    expect(part('.day-range').value).toBe(String(RESTING_MINUTE));
    expect(part('.day-time').textContent).toBe('12:25');
    expect(part('.day-play').textContent).toBe('Play');
  });

  it('freezes the projector and the phone when the wifi is cut, while the tablet keeps every result', () => {
    at(870);
    const before = [projector(), phone()];
    wifi().click();
    expect(wifi().getAttribute('aria-checked')).toBe('false');
    expect(band.classList.contains('is-offline')).toBe(true);
    at(945);
    expect([projector(), phone()]).toEqual(before);
    expect(tablet()).toContain('All matches done');
    expect(tablet()).toContain('result saved here, waiting to send');
    expect(part('.day-figure-projector figcaption').textContent).toMatch(/until the wifi returns/);
  });

  it('catches every screen up when the wifi returns, and nothing is left waiting', () => {
    at(870);
    wifi().click();
    at(945);
    wifi().click();
    expect(wifi().getAttribute('aria-checked')).toBe('true');
    expect(band.classList.contains('is-offline')).toBe(false);
    expect(projector()).toContain('Champion');
    expect(phone()).toContain('beat Eka');
    expect(tablet()).not.toContain('waiting to send');
  });

  it('has its own wifi drop, which the visitor can end early and which comes back on a second run', () => {
    at(DROP_FROM + 10);
    expect(wifi().getAttribute('aria-checked')).toBe('false');
    wifi().click();
    expect(wifi().getAttribute('aria-checked')).toBe('true');
    at(DROP_FROM - 30);
    at(DROP_FROM + 10);
    expect(wifi().getAttribute('aria-checked')).toBe('false');
  });

  it('drops the wifi again from the "Wifi drops" jump after the visitor restored it', () => {
    const drop = [...band.querySelectorAll('.day-jumps button')].find(
      (button) => button.textContent === 'Wifi drops',
    );
    drop.click();
    wifi().click();
    expect(wifi().getAttribute('aria-checked')).toBe('true');
    drop.click();
    expect(wifi().getAttribute('aria-checked')).toBe('false');
  });

  it('marks results that have not been sent on the bracket', () => {
    at(870);
    wifi().click();
    at(945);
    const waiting = [...band.querySelectorAll('.day-win')].map((path) =>
      path.classList.contains('is-waiting'),
    );
    expect(waiting).toEqual([false, false, false, false, false, false, true]);
  });

  it('says the time and the news together to a screen reader', () => {
    at(605);
    expect(part('.day-range').getAttribute('aria-valuetext')).toBe(
      '10:05. Aiman wins quarter-final 1, 3 to 0.',
    );
  });

  it('jumps to a named moment, with the wifi back on', () => {
    wifi().click();
    [...band.querySelectorAll('.day-jumps button')].at(-1).click();
    expect(part('.day-range').value).toBe(String(DAY_END));
    expect(band.classList.contains('is-offline')).toBe(false);
    expect(part('.day-play').textContent).toBe('Play again');
  });
});

describe('the opening play-through', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    build();
  });
  afterEach(() => vi.useRealTimers());

  it('plays from the doors to midday once, then stops', async () => {
    day.start();
    expect(part('.day-range').value).toBe(String(DAY_START));
    await vi.advanceTimersByTimeAsync(1000);
    expect(part('.day-play').textContent).toBe('Pause');
    expect(part('.day-saying').getAttribute('aria-live')).toBe('off');
    await vi.advanceTimersByTimeAsync(10000);
    expect(part('.day-range').value).toBe(String(RESTING_MINUTE));
    expect(part('.day-play').textContent).toBe('Play');
    expect(part('.day-saying').getAttribute('aria-live')).toBe('polite');
  });

  it('gives way at once to a visitor who takes the clock', async () => {
    day.start();
    await vi.advanceTimersByTimeAsync(1500);
    at(900);
    await vi.advanceTimersByTimeAsync(5000);
    expect(part('.day-range').value).toBe('900');
  });

  it('does not start if the visitor moved first', async () => {
    day.start();
    at(700);
    await vi.advanceTimersByTimeAsync(5000);
    expect(part('.day-range').value).toBe('700');
  });
});
