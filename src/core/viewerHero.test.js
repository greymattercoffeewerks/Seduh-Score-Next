// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { createViewerHero } from './viewerHero.js';

const result = (name, score) => ({
  eventName: 'Night Cup',
  kicker: 'Latest result',
  lines: [
    { name, score, won: true },
    { name: 'Omar', score: 0 },
  ],
});

describe('createViewerHero', () => {
  it('leads with the winner, says so in words, and sets names as text', () => {
    const hero = createViewerHero()(result('<b>Aina</b>', 3));
    expect(hero.dataset.surface).toBe('field');
    expect(hero.querySelector('h2').textContent).toBe('Latest result Winner: <b>Aina</b>3');
    expect(hero.querySelector('b')).toBeNull();
    expect(hero.querySelectorAll('[data-won]')).toHaveLength(1);
    expect(hero.querySelector('.win-line').getAttribute('aria-hidden')).toBe('true');
  });

  it('draws the gold line once per result: still on a repeat, moving again for a new one', () => {
    const build = createViewerHero();
    expect(build(result('Aina', 3)).classList.contains('is-still')).toBe(false);
    expect(build(result('Aina', 3)).classList.contains('is-still')).toBe(true);
    expect(build(result('Hadi', 2)).classList.contains('is-still')).toBe(false);
  });

  it('gives a line nobody has won no gold, and an event with nothing yet only its name', () => {
    const leading = createViewerHero()({ lines: [{ name: 'Mei', score: '7/8' }] });
    expect(leading.querySelector('.win-line, [data-won]')).toBeNull();
    expect(leading.textContent).not.toContain('Winner');
    const bare = createViewerHero()({ eventName: 'Night Cup' });
    expect(bare.textContent).toBe('Night Cup');
    expect(bare.querySelector('h2')).toBeNull();
  });
});
