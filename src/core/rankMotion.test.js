// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
  captureRankState,
  playRankMotion,
  withRankMotion,
  markRankRow,
  RANK_KEY_ATTR,
  TICK_CLASS,
  RANK_COUNT,
  RANK_VALUE_ATTR,
} from './rankMotion.js';
import { COUNT_CLASS } from './countUp.js';

// jsdom has no layout, so each row's `top` is stubbed from a map the test controls.
function board(rows) {
  const root = document.createElement('div');
  for (const { key, top, value } of rows) {
    const row = document.createElement('div');
    const cell = document.createElement('span');
    cell.textContent = value;
    row.append(cell);
    markRankRow(row, key, [cell]);
    row.getBoundingClientRect = () => ({ top });
    root.append(row);
  }
  return root;
}

describe('rankMotion', () => {
  let root;
  beforeEach(() => {
    root = board([
      { key: 'A', top: 0, value: '1' },
      { key: 'B', top: 40, value: '2' },
    ]);
    root.getBoundingClientRect = () => ({ top: 0 });
  });

  it('captures the position and values of keyed rows', () => {
    const state = captureRankState(root);
    expect(state.get('B')).toEqual({ top: 40, values: ['2'] });
  });

  it('leaves a key that appears twice alone (never animates the wrong row)', () => {
    const dup = board([
      { key: 'A', top: 0, value: '1' },
      { key: 'A', top: 40, value: '2' },
    ]);
    expect(captureRankState(dup).has('A')).toBe(false);
  });

  it('slides a row that moved: starts offset by the old position, then releases', () => {
    const before = captureRankState(root);
    const next = board([
      { key: 'B', top: 0, value: '2' },
      { key: 'A', top: 40, value: '1' },
    ]);
    // The start offset is set, then committed (the root is measured), then released: record it at that moment.
    const starts = {};
    next.getBoundingClientRect = () => {
      for (const row of next.children)
        starts[row.getAttribute(RANK_KEY_ATTR)] = row.style.transform;
      return { top: 0 };
    };
    const moved = playRankMotion(next, before, { reduced: false });
    expect(moved).toBe(2);
    // B was at 40 and is now at 0: it starts 40px below its place; A was at 0 and is now at 40: 40px above.
    expect(starts).toEqual({ B: 'translateY(40px)', A: 'translateY(-40px)' });
    const rowA = next.querySelector(`[${RANK_KEY_ATTR}="A"]`);
    expect(rowA.classList.contains('rank-slide')).toBe(true);
    // released to its natural place: the inline transform is cleared so the CSS transition carries it
    expect(rowA.style.transform).toBe('');
  });

  it('ticks only the value that changed', () => {
    const before = captureRankState(root);
    const next = board([
      { key: 'A', top: 0, value: '9' },
      { key: 'B', top: 40, value: '2' },
    ]);
    next.getBoundingClientRect = () => ({ top: 0 });
    expect(playRankMotion(next, before, { reduced: false })).toBe(1);
    const cells = next.querySelectorAll('span');
    expect(cells[0].classList.contains(TICK_CLASS)).toBe(true);
    expect(cells[1].classList.contains(TICK_CLASS)).toBe(false);
  });

  it('does nothing at all under reduced motion: the update is instant', () => {
    const before = captureRankState(root);
    const next = board([
      { key: 'B', top: 0, value: '8' },
      { key: 'A', top: 40, value: '9' },
    ]);
    expect(playRankMotion(next, before, { reduced: true })).toBe(0);
    expect(next.querySelector('.rank-slide')).toBeNull();
    expect(next.querySelector(`.${TICK_CLASS}`)).toBeNull();
  });

  it('leaves a hidden row out: it has no position to slide from', () => {
    const hidden = board([{ key: 'H', top: 0, value: '1' }]);
    hidden.firstChild.hidden = true;
    expect(captureRankState(hidden).has('H')).toBe(false);
    const before = new Map([['H', { top: 0, values: ['1'] }]]);
    const shown = board([{ key: 'H', top: 300, value: '1' }]);
    expect(playRankMotion(shown, before, { reduced: false })).toBe(1);
    shown.firstChild.hidden = true;
    expect(playRankMotion(shown, before, { reduced: false })).toBe(0);
  });

  it('does not animate a key that appears twice in the redrawn list', () => {
    const before = new Map([['A', { top: 0, values: ['1'] }]]);
    const next = board([
      { key: 'A', top: 0, value: '7' },
      { key: 'A', top: 40, value: '1' },
    ]);
    expect(playRankMotion(next, before, { reduced: false })).toBe(0);
    expect(next.querySelector('.rank-slide')).toBeNull();
    expect(next.querySelector(`.${TICK_CLASS}`)).toBeNull();
  });

  it('reads the OS reduced-motion setting when none is passed', () => {
    const original = window.matchMedia;
    const next = () =>
      board([
        { key: 'B', top: 0, value: '2' },
        { key: 'A', top: 40, value: '1' },
      ]);
    try {
      window.matchMedia = () => ({ matches: true });
      expect(playRankMotion(next(), captureRankState(root))).toBe(0);
      window.matchMedia = () => ({ matches: false });
      expect(playRankMotion(next(), captureRankState(root))).toBe(2);
    } finally {
      window.matchMedia = original;
    }
  });

  it('ignores new and removed rows, and an empty previous state', () => {
    const next = board([{ key: 'Z', top: 0, value: '1' }]);
    expect(playRankMotion(next, captureRankState(root), { reduced: false })).toBe(0);
    expect(playRankMotion(next, new Map(), { reduced: false })).toBe(0);
  });

  it('withRankMotion runs the redraw exactly once and returns its result', () => {
    let calls = 0;
    const result = withRankMotion(root, () => {
      calls += 1;
      return 'cleanup';
    });
    expect(calls).toBe(1);
    expect(result).toBe('cleanup');
  });

  it('withRankMotion does not swallow a redraw failure', () => {
    expect(() =>
      withRankMotion(root, () => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
  });
});

describe('rankMotion count-up', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const rows = (value) => board([{ key: 'A', top: 0, value }]);
  const play = (from, to, mark) => {
    const before = captureRankState(rows(from));
    const next = rows(to);
    if (mark) next.querySelector('span').setAttribute(RANK_VALUE_ATTR, RANK_COUNT);
    next.getBoundingClientRect = () => ({ top: 0 });
    playRankMotion(next, before, { reduced: false });
    return next.querySelector('span');
  };

  it('counts a whole-number cell marked "count", with the final number already in it', () => {
    const cell = play('35', '44', true);
    expect(cell.classList.contains(COUNT_CLASS)).toBe(true);
    expect(cell.classList.contains(TICK_CLASS)).toBe(false);
    expect(cell.firstChild.textContent).toBe('44');
  });

  it('ticks an unmarked cell, and a marked cell that is not a whole number', () => {
    expect(play('35', '44', false).classList.contains(TICK_CLASS)).toBe(true);
    expect(play('1:20.0', '1:23.4', true).classList.contains(TICK_CLASS)).toBe(true);
  });

  it('counts nothing under reduced motion', () => {
    const before = captureRankState(rows('35'));
    const next = rows('44');
    next.querySelector('span').setAttribute(RANK_VALUE_ATTR, RANK_COUNT);
    expect(playRankMotion(next, before, { reduced: true })).toBe(0);
    expect(next.querySelector(`.${COUNT_CLASS}`)).toBeNull();
  });
});

describe('rankMotion memory (a board that was not on screen when its numbers changed)', () => {
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const rows = (value) => {
    const r = board([{ key: 'A', top: 0, value }]);
    r.querySelector('span').setAttribute(RANK_VALUE_ATTR, RANK_COUNT);
    return r;
  };

  it('compares an empty screen with the last numbers the room saw, and remembers what it drew', () => {
    const memory = new Map([['A', ['35 pts']]]);
    const empty = document.createElement('div');
    withRankMotion(empty, () => empty.append(...rows('44 pts').childNodes), { memory });
    const cell = empty.querySelector('span');
    expect(cell.classList.contains(COUNT_CLASS)).toBe(true);
    expect(memory.get('A')).toEqual(['44 pts']);
  });

  it('prefers what is on screen over memory, and does nothing with neither', () => {
    const root = rows('35 pts');
    const memory = new Map([['A', ['1 pts']]]);
    withRankMotion(root, () => root.replaceChildren(...rows('35 pts').childNodes), { memory });
    expect(root.querySelector(`.${COUNT_CLASS}`)).toBeNull(); // unchanged against the screen, not against memory
    const fresh = document.createElement('div');
    withRankMotion(fresh, () => fresh.append(...rows('9 pts').childNodes));
    expect(fresh.querySelector(`.${COUNT_CLASS}`)).toBeNull();
  });

  it('never reads a running count-up overlay as the cell value', () => {
    const root = rows('35 pts');
    const before = captureRankState(root);
    const next = rows('44 pts');
    playRankMotion(next, before, { reduced: false });
    expect(captureRankState(next).get('A').values).toEqual(['44 pts']); // not "44 pts35 pts"
  });
});
