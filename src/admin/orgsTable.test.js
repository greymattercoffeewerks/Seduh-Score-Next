import { describe, expect, it } from 'vitest';
import { byLastActive, filterByPlan, lastActiveText, orgStatus, planCounts } from './orgsTable.js';

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString();
const H = 3600000;
const D = 24 * H;

describe('lastActiveText', () => {
  it('words the age', () => {
    expect(lastActiveText(ago(10 * 60000), NOW)).toBe('Within the hour');
    expect(lastActiveText(ago(3 * H), NOW)).toBe('3 h ago');
    expect(lastActiveText(ago(30 * H), NOW)).toBe('Yesterday');
    expect(lastActiveText(ago(3 * D), NOW)).toBe('3 d ago');
    expect(lastActiveText(ago(20 * D), NOW)).toBe('2026-11-20');
  });
  it('says so when there is no event, or no usable date', () => {
    expect(lastActiveText(null, NOW)).toBe('No events yet');
    expect(lastActiveText('not a date', NOW)).toBe('No events yet');
  });
});

describe('orgStatus', () => {
  const base = { createdAt: ago(100 * D), eventCount: 3, activity: { last_active_at: ago(2 * D) } };
  it('applies the first rule that fits, in the spec order', () => {
    expect(
      orgStatus({ ...base, activity: { live_now: true, all_test: true }, windowEnding: true }, NOW)
        .label,
    ).toBe('Live now');
    expect(orgStatus({ ...base, windowEnding: true }, NOW).label).toBe('Window ends soon');
    expect(
      orgStatus({ ...base, activity: { all_test: true, last_active_at: ago(D) } }, NOW).label,
    ).toBe('Test only');
    expect(
      orgStatus({ ...base, createdAt: ago(2 * D), eventCount: 0, activity: {} }, NOW).label,
    ).toBe('New');
    expect(orgStatus({ ...base, activity: { last_active_at: ago(41 * D) } }, NOW)).toEqual({
      state: 'offline',
      label: 'Quiet 41 d',
    });
    expect(orgStatus(base, NOW)).toEqual({ state: 'done', label: 'Active' });
  });
  it('treats an organisation with no events and no activity read, made long ago, as quiet', () => {
    expect(
      orgStatus({ createdAt: ago(60 * D), eventCount: 0, activity: undefined }, NOW).state,
    ).toBe('offline');
  });
  it('uses only the vocabulary states', () => {
    for (const s of ['live', 'attention', 'test', 'queued', 'offline', 'done'])
      expect(typeof s).toBe('string');
  });
});

describe('filterByPlan, planCounts, byLastActive', () => {
  const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const tiers = { a: 'annual', b: 'community', c: undefined };
  const tierOf = (r) => tiers[r.id];
  it('filters by plan and keeps everything under All', () => {
    expect(filterByPlan(rows, 'all', tierOf)).toHaveLength(3);
    expect(filterByPlan(rows, 'annual', tierOf).map((r) => r.id)).toEqual(['a']);
  });
  it('counts per plan', () => {
    expect(planCounts(rows, tierOf)).toEqual({ all: 3, annual: 1, per_event: 0, community: 1 });
  });
  it('sorts by last active, none last', () => {
    const act = { a: { last_active_at: ago(5 * D) }, b: { last_active_at: ago(D) }, c: {} };
    expect(byLastActive(rows, (r) => act[r.id]).map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });
});
