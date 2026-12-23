import { describe, it, expect, vi } from 'vitest';
import { renderVoteCounter, shortName, TILE_NAME_MAX } from './voteCounter.js';

const cups = [
  { id: 'a', name: 'Dewi' },
  { id: 'b', name: 'Eko' },
  { id: 'c', name: 'Nur Aisyah Binti Mohd Zulkifli' },
];

describe('shortName', () => {
  it('keeps a short name and shortens a long one to fit a button', () => {
    expect(shortName('Dewi')).toBe('Dewi');
    expect(shortName('Nur Aisyah Binti Mohd Zulkifli')).toBe('Nur A.');
  });
  it('the vote tile keeps a name to eight characters, so wide letters fit a 360px tile', () => {
    expect(TILE_NAME_MAX).toBe(8);
    expect(shortName('Muhammad', TILE_NAME_MAX)).toBe('Muhammad');
    expect(shortName('Muhammad Faiz', TILE_NAME_MAX)).toBe('Muhamma\u2026');
    expect(shortName('Abdulrahman', TILE_NAME_MAX)).toBe('Abdulra\u2026');
    for (const n of ['Muhammad Faiz', 'Abdulrahman', 'Wan Nurul Aisyah']) {
      expect([...shortName(n, TILE_NAME_MAX)].length).toBeLessThanOrEqual(8);
    }
  });
  it('the tile itself shows the eight-character name (a sentence elsewhere keeps nine)', () => {
    const root = renderVoteCounter({
      idPrefix: 't',
      cups: [{ id: 'x', name: 'Muhammad Faiz' }],
      counts: {},
      need: 3,
      onSet: () => {},
    });
    expect(root.querySelector('.liga-cup-name').textContent).toBe('Muhamma\u2026');
    expect(shortName('Muhammad Faiz')).toBe('Muhammad\u2026');
  });
});

describe('renderVoteCounter', () => {
  const make = (counts, onSet = () => {}, extra = {}) =>
    renderVoteCounter({ idPrefix: 't', cups, counts, need: 3, onSet, ...extra });

  it('tapping a cup asks for its count plus one; minus asks for one less', () => {
    const onSet = vi.fn();
    const root = make({ a: 1 }, onSet);
    root.querySelector('[data-cup="a"]').click();
    root.querySelector('.liga-less[aria-label*="Dewi"]').click();
    expect(onSet.mock.calls).toEqual([
      ['a', 2, { total: 2, need: 3, what: 'votes' }],
      ['a', 0, { total: 0, need: 3, what: 'votes' }],
    ]);
  });
  it('tells the screen the running total after the tap, so it can say "2 of 3 votes in" aloud', () => {
    const onSet = vi.fn();
    const root = make({ a: 1, b: 1 }, onSet, { what: 'revotes' });
    root.querySelector('[data-cup="c"]').click();
    expect(onSet).toHaveBeenCalledWith('c', 1, { total: 3, need: 3, what: 'revotes' });
  });
  it('says how many votes are in, in words, and speaks the full name', () => {
    const root = make({ b: 2 });
    expect(root.querySelector('.liga-progress').textContent).toBe('2 of 3 votes in');
    expect(root.querySelector('[data-cup="c"]').getAttribute('aria-label')).toContain(
      'Nur Aisyah Binti Mohd Zulkifli',
    );
  });
  it('refuses a vote once the total is reached, but still allows taking one back', () => {
    const onSet = vi.fn();
    const root = make({ a: 2, b: 1 }, onSet);
    root.querySelector('[data-cup="c"]').click();
    expect(onSet).not.toHaveBeenCalled();
    root.querySelector('.liga-less[aria-label*="Eko"]').click();
    expect(onSet).toHaveBeenCalledWith('b', 0, { total: 2, need: 3, what: 'votes' });
  });
  it('cannot go below zero', () => {
    const onSet = vi.fn();
    make({}, onSet).querySelector('.liga-less').click();
    expect(onSet).not.toHaveBeenCalled();
  });
  it('is inert while disabled (a confirmed match)', () => {
    const onSet = vi.fn();
    make({ a: 1 }, onSet, { disabled: true }).querySelector('[data-cup="a"]').click();
    expect(onSet).not.toHaveBeenCalled();
  });
  it('totals only the cups on show: a stale count for a cup that left the pool does not fill it', () => {
    const root = renderVoteCounter({
      idPrefix: 't',
      cups: [cups[0], cups[1]],
      counts: { c: 2, a: 1 },
      need: 3,
      onSet: () => {},
    });
    expect(root.querySelector('.liga-progress').textContent).toBe('1 of 3 votes in');
    expect(root.querySelector('[data-cup="a"]').getAttribute('aria-disabled')).toBeNull();
  });
});
