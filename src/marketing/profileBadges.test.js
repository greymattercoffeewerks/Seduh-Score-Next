// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normaliseBadges } from '../core/seduhBadges.js';
import {
  BADGE_COPY,
  buildBadgesSection,
  copyFor,
  dateWords,
  latestUnlock,
  progressWords,
  shelvesFor,
} from './profileBadges.js';

const badges = (over = {}) =>
  normaliseBadges({
    has_badges: true,
    earned: [
      { key: 'first_pour', tier: 'bronze', earned_on: '2026-10-01' },
      { key: 'champion', tier: 'gold', earned_on: '2026-11-27' },
    ],
    granted: [{ key: 'founder', tier: 'teal', earned_on: '2026-12-01' }],
    locked: [
      { key: 'judges_chair', tier: 'silver', awardable: false },
      { key: 'hat_trick', tier: 'gold', awardable: true },
    ],
    progress: { hat_trick: { have: 1, need: 3 } },
    earned_total: 12,
    ...over,
  });

describe('copy', () => {
  it('gives every catalogue key a name and a how-to, and an unknown key a spaced-out name', () => {
    for (const k of Object.keys(BADGE_COPY)) {
      expect(BADGE_COPY[k].name.length).toBeGreaterThan(0);
      expect(BADGE_COPY[k].how.length).toBeGreaterThan(0);
    }
    expect(copyFor('brand_new_one').name).toBe('Brand new one');
  });
  it('words dates and progress', () => {
    expect(dateWords('2026-11-27')).toBe('27 Nov 2026');
    expect(dateWords('2026-13-01')).toBeNull();
    expect(dateWords(null)).toBeNull();
    expect(progressWords({ regular: { have: 2, need: 5 } }, 'regular')).toBe('2 of 5');
    expect(progressWords({ regular: { have: 5, need: 5 } }, 'regular')).toBeNull();
  });
});

describe('shelves', () => {
  it('picks the newest dated unlock', () => {
    expect(latestUnlock(badges()).key).toBe('champion');
    expect(latestUnlock(badges({ earned: [{ key: 'podium', tier: 'silver' }] }))).toBeNull();
  });
  it('shows awardable locked badges (with progress) before the ones that cannot be awarded yet', () => {
    expect(shelvesFor(badges()).locked.map((l) => l.key)).toEqual(['hat_trick', 'judges_chair']);
  });
});

describe('buildBadgesSection', () => {
  it('draws earned, locked and granted shelves, with granted badges as octagons', () => {
    const root = buildBadgesSection(badges());
    expect(root.textContent).toContain('2 of 12 earned');
    expect(root.textContent).toContain('Latest unlock · 27 Nov 2026');
    expect(root.textContent).toContain('Granted by Seduh');
    const polys = [...root.querySelectorAll('polygon')].map(
      (p) => p.getAttribute('points').split(' ').length,
    );
    expect(polys.filter((n) => n === 6)).toHaveLength(5); // latest card + 2 earned + 2 locked hexagons
    expect(polys.filter((n) => n === 8)).toHaveLength(1); // the granted octagon
    expect(root.querySelector('.ach-locked .ach-sub').textContent).toBe('1 of 3');
  });
  it('states what a locked badge is in words, not by colour alone', () => {
    const tile = [...buildBadgesSection(badges()).querySelectorAll('.ach-locked')].find((t) =>
      t.textContent.includes('Judge'),
    );
    expect(tile.getAttribute('aria-label')).toContain('locked');
    expect(tile.textContent).toContain('Not awarded yet');
  });
  it('draws nothing when there are no badges, or nothing earned or granted', () => {
    expect(buildBadgesSection(normaliseBadges(null))).toBeNull();
    expect(buildBadgesSection(badges({ earned: [], granted: [] }))).toBeNull();
  });
  it('puts a hostile key in as text only', () => {
    const b = badges({
      earned: [{ key: 'x_' + 'a'.repeat(5), tier: 'gold', earned_on: '2026-11-27' }],
    });
    expect(buildBadgesSection(b).querySelector('img,script')).toBeNull();
  });
});
