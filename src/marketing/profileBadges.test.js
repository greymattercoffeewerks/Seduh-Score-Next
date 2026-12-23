// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normaliseBadges } from '../core/seduhBadges.js';
import {
  BADGE_COPY,
  bandWords,
  isRare,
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
    expect(root.querySelector('.ach-locked .ach-sub').textContent).toBe('Locked · 1 of 3');
  });
  it('states what a locked badge is in words, not by colour alone', () => {
    const tile = [...buildBadgesSection(badges()).querySelectorAll('.ach-locked')].find((t) =>
      t.textContent.includes('Judge'),
    );
    expect(tile.querySelector('.ach-sub').textContent).toBe('Locked · Not awarded yet');
    expect(tile.querySelector('.ach-how')).not.toBeNull(); // the how-to is visible text, not only a label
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

describe('Rare badges (under 10% of competitors)', () => {
  const rareBadges = () =>
    badges({
      earned: [
        { key: 'champion', tier: 'gold', earned_on: '2026-11-27', band: 5 },
        { key: 'podium', tier: 'silver', earned_on: '2026-10-01', band: 25 },
        { key: 'first_pour', tier: 'bronze', earned_on: '2026-10-01' },
      ],
    });
  it('is rare at a band of 10 or less, and words the band', () => {
    expect(isRare({ band: 5 })).toBe(true);
    expect(isRare({ band: 10 })).toBe(true);
    expect(isRare({ band: 25 })).toBe(false);
    expect(isRare({ band: null })).toBe(false);
    expect(bandWords({ band: 5 })).toBe('Top 5%');
    expect(bandWords({ band: null })).toBeNull();
  });
  it('marks a rare tile with a diamond and the word rare, and shows the band instead of the date', () => {
    const root = buildBadgesSection(rareBadges());
    const tiles = [...root.querySelectorAll('.ach-earned')];
    const champion = tiles.find((t) => t.textContent.includes('Champion'));
    expect(champion.querySelector('.ach-diamond')).not.toBeNull();
    expect(champion.querySelector('.ach-sub').textContent).toMatch(/^\w+ · Rare · Top 5%$/);
    const podium = tiles.find((t) => t.textContent.includes('Podium'));
    expect(podium.querySelector('.ach-diamond')).toBeNull();
    expect(podium.querySelector('.ach-sub').textContent).toMatch(/^\w+ · Top 25%$/);
    const common = tiles.find((t) => t.textContent.includes('First Pour'));
    expect(common.querySelector('.ach-sub').textContent).toMatch(/^\w+ · 1 Oct 2026$/);
  });
  it('makes a rare latest unlock a button with a visible sound switch; a common one is not', () => {
    const rare = buildBadgesSection(rareBadges());
    expect(rare.querySelector('button.ach-latest-rare')).not.toBeNull();
    expect(rare.querySelector('.ach-sound').textContent).toMatch(/Unlock sound: (on|off)/);
    const common = buildBadgesSection(badges());
    expect(common.querySelector('button.ach-latest-rare')).toBeNull();
    expect(common.querySelector('.ach-sound')).toBeNull();
  });
});
