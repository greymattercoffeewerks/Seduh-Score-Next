// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { EMPTY_BADGES, fetchSeduhBadges, normaliseBadges } from './seduhBadges.js';

const door = (over = {}) => ({
  has_badges: true,
  earned: [{ key: 'podium', tier: 'silver', earned_on: '2026-11-27', band: null }],
  granted: [
    { key: 'founder', tier: 'teal', earned_on: '2026-12-01' },
    { key: 'the_architect', tier: 'teal', granted_on: '2026-12-23' },
  ],
  locked: [
    { key: 'champion', tier: 'gold', awardable: true },
    { key: 'judges_chair', tier: 'silver', awardable: false },
  ],
  progress: { hat_trick: { have: 1, need: 3 } },
  earned_total: 12,
  ...over,
});

describe('normaliseBadges', () => {
  it('shapes a full answer', () => {
    const b = normaliseBadges(door());
    expect(b.hasBadges).toBe(true);
    expect(b.earned).toEqual([{ key: 'podium', tier: 'silver', on: '2026-11-27', band: null }]);
    expect(b.granted.map((g) => [g.key, g.on])).toEqual([
      ['founder', '2026-12-01'],
      ['the_architect', '2026-12-23'],
    ]);
    expect(b.locked.map((l) => l.awardable)).toEqual([true, false]);
    expect(b.progress.hat_trick).toEqual({ have: 1, need: 3 });
    expect(b.earnedTotal).toBe(12);
  });
  it('is empty for anything that is not has_badges true', () => {
    for (const raw of [
      null,
      undefined,
      'x',
      [],
      {},
      { has_badges: false },
      { has_badges: 'true' },
    ]) {
      expect(normaliseBadges(raw)).toBe(EMPTY_BADGES);
    }
  });
  it('drops malformed rows and never throws', () => {
    const b = normaliseBadges(
      door({
        earned: [
          null,
          'x',
          { key: 7 },
          { key: 'Bad Key' },
          { key: 'podium', tier: 'rainbow', earned_on: 'soon', band: 3 },
        ],
        granted: 'nope',
        locked: [{ key: '../x' }],
        progress: {
          hat_trick: { have: 99, need: 3 },
          regular: { have: 1, need: 0 },
          'bad key': { have: 1, need: 2 },
        },
        earned_total: -4,
      }),
    );
    expect(b.earned).toEqual([{ key: 'podium', tier: 'bronze', on: null, band: null }]);
    expect(b.granted).toEqual([]);
    expect(b.locked).toEqual([]);
    expect(b.progress).toEqual({ hat_trick: { have: 3, need: 3 } });
    expect(b.earnedTotal).toBe(0);
  });
  it('keeps only a known rarity band', () => {
    expect(normaliseBadges(door({ earned: [{ key: 'podium', band: 10 }] })).earned[0].band).toBe(
      10,
    );
    expect(
      normaliseBadges(door({ earned: [{ key: 'podium', band: 7 }] })).earned[0].band,
    ).toBeNull();
  });
});

describe('fetchSeduhBadges', () => {
  it('asks the one door with the handle and shapes the answer', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: door(), error: null });
    const b = await fetchSeduhBadges('alpha', { rpc });
    expect(rpc).toHaveBeenCalledWith('public_seduh_badges', { p_handle: 'alpha' });
    expect(b.earned).toHaveLength(1);
  });
  it('throws a failed read, so the page can leave the badges out', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: new Error('boom') });
    await expect(fetchSeduhBadges('alpha', { rpc })).rejects.toThrow('boom');
  });
});
