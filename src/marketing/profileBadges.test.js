// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { normaliseBadges } from '../core/seduhBadges.js';
import {
  BADGE_COPY,
  badgeImageUrl,
  BADGES_WITHOUT_ART,
  bandWords,
  isRare,
  tipTop,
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
  it('says just "Locked" (never "Locked · Locked") for an awardable badge with no progress count', () => {
    const root = buildBadgesSection(
      badges({
        locked: [
          { key: 'podium', tier: 'silver', awardable: true },
          { key: 'champion', tier: 'gold', awardable: true },
          { key: 'regular', tier: 'bronze', awardable: true },
          { key: 'all_rounder', tier: 'silver', awardable: false },
        ],
        earned: [{ key: 'first_pour', tier: 'bronze', earned_on: '2026-10-01' }],
        progress: { regular: { have: 2, need: 5 }, all_rounder: { have: 2, need: 3 } },
      }),
    );
    const sub = (name) =>
      [...root.querySelectorAll('.ach-locked')]
        .find((t) => t.querySelector('.ach-name').textContent === name)
        .querySelector('.ach-sub').textContent;
    expect(sub('Podium')).toBe('Locked');
    expect(sub('Champion')).toBe('Locked');
    expect(sub('Regular')).toBe('Locked · 2 of 5');
    // a badge that cannot be earned yet never promises progress, even when the database counts something
    expect(sub('All-Rounder')).toBe('Locked · Not awarded yet');
    for (const t of root.querySelectorAll('.ach-locked .ach-sub')) {
      expect(t.textContent).not.toMatch(/Locked · Locked/);
    }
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

describe('badge artwork', () => {
  it('names the picture from the badge key, and the dimmed one for a locked badge', () => {
    expect(badgeImageUrl('first_pour')).toBe('/badges/first-pour.webp');
    expect(badgeImageUrl('class_of_2026', true)).toBe('/badges/class-of-2026-locked.webp');
  });
  it('has a picture and a locked picture in public/badges for every badge the page can show', async () => {
    const { existsSync } = await import('node:fs');
    for (const key of Object.keys(BADGE_COPY)) {
      if (BADGES_WITHOUT_ART.has(key)) continue; // no illustration yet: the line icon stands in
      for (const locked of [false, true]) {
        expect(existsSync(`public${badgeImageUrl(key, locked)}`), `${key} ${locked}`).toBe(true);
      }
    }
  });
  it('swaps the line icon for the artwork once it has loaded, and keeps the icon until then', () => {
    const root = document.createElement('div');
    root.append(buildBadgesSection(badges()));
    expect(root.querySelector('.ach-tile svg.ach-gem')).not.toBeNull();
    expect(root.querySelector('.ach-tile img.ach-art-img')).toBeNull(); // not in the page until it has loaded
  });
  it('writes the Founder number on its tile in words', () => {
    const root = document.createElement('div');
    root.append(buildBadgesSection(badges(), { numberLabel: '#0007' }));
    const tile = [...root.querySelectorAll('.ach-tile')].find((t) =>
      t.textContent.includes('Founder'),
    );
    expect(tile.querySelector('.ach-sub').textContent).toContain('#0007');
  });
  it('puts the artwork in its place when the picture loads: hidden from screen readers, with the Rare diamond', () => {
    const rare = badges({
      earned: [{ key: 'champion', tier: 'gold', earned_on: '2026-11-27', band: 5 }],
    });
    const root = document.createElement('div');
    const created = [];
    const RealImage = globalThis.Image;
    globalThis.Image = class extends RealImage {
      constructor() {
        super();
        created.push(this);
      }
    };
    try {
      root.append(buildBadgesSection(rare));
    } finally {
      globalThis.Image = RealImage;
    }
    expect(created.length).toBeGreaterThan(0);
    for (const img of created) img.dispatchEvent(new Event('load'));
    const art = root.querySelector('.ach-tile.ach-rare .ach-art');
    expect(art.getAttribute('aria-hidden')).toBe('true');
    expect(art.querySelector('img').getAttribute('alt')).toBe('');
    expect(art.querySelector('.ach-diamond')).not.toBeNull();
    expect(root.querySelector('.ach-tile svg.ach-gem')).toBeNull(); // the stand-in was replaced
  });
  it('names Founder as the one Seduh ID #0001 and Pioneer as one of the first 25, both with their number', () => {
    expect(copyFor('founder').how).toContain('#0001');
    expect(copyFor('founder').how).toContain('only one');
    expect(copyFor('pioneer').name).toBe('Pioneer');
    expect(copyFor('pioneer').how).toBe('One of the first 25 Seduh IDs.');
    const root = buildBadgesSection(
      badges({
        granted: [{ key: 'pioneer', tier: 'teal', earned_on: '2026-12-01' }],
      }),
      { numberLabel: '#0007' },
    );
    const tile = [...root.querySelectorAll('.ach-tile')].find((t) =>
      t.textContent.includes('Pioneer'),
    );
    expect(tile.querySelector('.ach-sub').textContent).toContain('#0007');
  });
  it('asks for the Pioneer picture now that it has one', () => {
    const created = [];
    const RealImage = globalThis.Image;
    globalThis.Image = class extends RealImage {
      constructor() {
        super();
        created.push(this);
      }
    };
    try {
      buildBadgesSection(
        badges({
          earned: [],
          locked: [],
          granted: [{ key: 'pioneer', tier: 'teal', earned_on: '2026-12-01' }],
        }),
      );
    } finally {
      globalThis.Image = RealImage;
    }
    expect(created.map((i) => i.src)).toEqual([expect.stringContaining('/badges/pioneer.webp')]);
    expect(BADGES_WITHOUT_ART.has('pioneer')).toBe(false);
  });
});

describe('badge description on hover, tap and Tab', () => {
  it('shows what a badge means from its button, and puts it away on Escape', () => {
    const root = document.createElement('div');
    document.body.append(root);
    root.append(buildBadgesSection(badges(), { numberLabel: '#0001' }));
    const tile = [...root.querySelectorAll('.ach-tile')].find(
      (t) => t.dataset.tipTitle === 'Founder',
    );
    const tip = root.querySelector('[role="tooltip"]');
    expect(tip.hidden).toBe(true);
    tile.querySelector('.ach-hit').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain('Founder');
    expect(tip.textContent).toContain('Seduh ID #0001');
    expect(tile.querySelector('.ach-hit').getAttribute('aria-describedby')).toBe(tip.id);
    root
      .querySelector('.ach-grid')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(tip.hidden).toBe(true);
  });

  it('opens the description below the badge, or above it when the window has no room below', () => {
    const tile = { top: 300, bottom: 360 };
    expect(tipTop(tile, 80, 800)).toBe(362); // room below: under the badge
    const low = { top: 700, bottom: 760 };
    expect(tipTop(low, 80, 800)).toBe(700 - 2 - 80); // 780 + 80 > 800: above, so no line falls off the window
    const tiny = { top: 20, bottom: 80 };
    expect(tipTop(tiny, 90, 100)).toBeGreaterThanOrEqual(0); // no room either way: never above the window top
  });

  it('places the opened description above a badge that sits at the bottom of the window', () => {
    const root = document.createElement('div');
    document.body.append(root);
    root.append(buildBadgesSection(badges()));
    const tip = root.querySelector('[role="tooltip"]');
    Object.defineProperty(tip, 'offsetHeight', { configurable: true, value: 90 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });
    const tile = root.querySelector('.ach-tile');
    tile.getBoundingClientRect = () => ({ top: 700, bottom: 760, left: 0, width: 60, height: 60 });
    tile.querySelector('.ach-hit').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    // the rail is at 0 in jsdom, so inset = viewport top: 700 - 2 - 90
    expect(tip.style.insetBlockStart).toBe('608px');
  });

  it('keeps every badge in ONE row, granted ones included', () => {
    const root = document.createElement('div');
    root.append(buildBadgesSection(badges()));
    expect(root.querySelectorAll('.ach-grid')).toHaveLength(1);
    expect(root.querySelector('.ach-granted')).not.toBeNull();
  });

  it('keeps the description when Tab scrolls the row to a badge, and still hides it on a plain scroll', () => {
    const root = document.createElement('div');
    document.body.append(root);
    root.append(buildBadgesSection(badges()));
    const list = root.querySelector('.ach-grid');
    const tip = root.querySelector('[role="tooltip"]');
    const hit = root.querySelectorAll('.ach-hit')[2];
    hit.focus(); // focus shows it, and the browser then scrolls the row to the badge
    expect(tip.hidden).toBe(false);
    list.dispatchEvent(new Event('scroll'));
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toContain(hit.closest('.ach-tile').dataset.tipTitle);
    // a scroll the person starts (focus is elsewhere) puts it away
    hit.blur();
    hit.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(tip.hidden).toBe(false);
    document.body.focus();
    list.dispatchEvent(new Event('scroll'));
    expect(tip.hidden).toBe(true);
  });
});
