// @vitest-environment jsdom
// The count-up on the REAL screens: each format's own projector code builds the standings cells, so a count-up that
// only works on a bare number passes a sample cell and never runs in a room. These tests mount each format's real
// screen, move to its standings page, republish with changed numbers, and read what the screen's cells do.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { selectBtcScreen } from './formats/btc/projectorScreens.js';
import { selectProjectorScreen } from './formats/cup-taster/projectorScreens.js';
import { selectLigaScreen } from './formats/liga-seduh/projectorScreens.js';
import { COUNT_CLASS, COUNT_OVERLAY_CLASS } from './core/countUp.js';
import { TICK_CLASS } from './core/rankMotion.js';

const DWELL = 10_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn) => setTimeout(() => fn(performance.now()), 16));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// Mount the screen, step to the page that shows the standings, republish with `next`, and return the first row's
// cells as the screen drew them: the real text, whether it counts or ticks, and the overlay text on show.
function republish(screen, first, next) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = screen.mount(host, first);
  let steps = 0;
  while (!host.querySelector('.stage-standing-row') && steps < 8) {
    vi.advanceTimersByTime(DWELL);
    steps += 1;
  }
  expect(host.querySelector('.stage-standing-row')).not.toBeNull();
  handle.update(next);
  const cells = [
    ...host.querySelector('.stage-standing-row').querySelectorAll('.stage-standing-cell'),
  ].map((cell) => ({
    real: cell.textContent.replace(
      cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)?.textContent ?? '',
      '',
    ),
    counting: cell.classList.contains(COUNT_CLASS),
    ticking: cell.classList.contains(TICK_CLASS),
    overlay: cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)?.textContent ?? null,
  }));
  handle.destroy();
  return cells;
}

describe('count-up on the real projector screens', () => {
  it('BTC: "7 wins" and "259 pts" count their number and keep their words', () => {
    const table = (wins, points) => ({
      phase: 'preliminary',
      standings: [
        { position: 1, teamName: 'Bean Scene', country: null, played: 8, wins, points },
        { position: 2, teamName: 'Grind House', country: null, played: 8, wins: 1, points: 40 },
      ],
    });
    const first = table(6, 240);
    const cells = republish(selectBtcScreen(first), first, table(7, 259));
    expect(cells).toEqual([
      { real: '7 wins', counting: true, ticking: false, overlay: '6 wins' },
      { real: '259 pts', counting: true, ticking: false, overlay: '240 pts' },
    ]);
  });

  it('Cup Taster: "6/8" counts the 6, and the time ticks instead', () => {
    const stage = { kind: 'prelims', ordinal: 1, setCount: 8 };
    const table = (numCorrect, secs) => ({
      stage,
      standings: [
        {
          position: 1,
          displayName: 'Cupper 1',
          numCorrect,
          totalElapsedSecs: secs,
          tieStatus: null,
        },
        {
          position: 2,
          displayName: 'Cupper 2',
          numCorrect: 2,
          totalElapsedSecs: 300,
          tieStatus: null,
        },
      ],
    });
    const first = table(5, 245);
    const cells = republish(selectProjectorScreen(first), first, table(6, 230));
    expect(cells[0]).toEqual({ real: '6/8', counting: true, ticking: false, overlay: '5/8' });
    expect(cells[1].counting).toBe(false);
    expect(cells[1].ticking).toBe(true);
  });

  it('Liga: "6 pts" and "3 played" count their number and keep their words', () => {
    const table = (points, played) => ({
      eventName: 'Liga Test',
      phase: 'live',
      brewers: 2,
      rounds: { current: 2, total: 2 },
      table: [
        { position: 1, name: 'Alya', points, wins: 0, played, withdrawn: false, level: false },
        { position: 2, name: 'Bima', points: 1, wins: 0, played, withdrawn: false, level: false },
      ],
      cut: null,
      nowPlaying: [],
      recent: [],
      final: null,
      champion: null,
    });
    const first = table(4, 2);
    const cells = republish(selectLigaScreen(first), first, table(6, 3));
    expect(cells).toEqual([
      { real: '6 pts', counting: true, ticking: false, overlay: '4 pts' },
      { real: '3 played', counting: true, ticking: false, overlay: '2 played' },
    ]);
  });
});
