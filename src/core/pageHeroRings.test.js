import { describe, expect, it } from 'vitest';
import { PAGE_HERO_RING_COUNT, buildPageHeroRings } from './pageHeroRings.js';

describe('buildPageHeroRings', () => {
  it('draws seven rings and a centre dot, hidden from assistive tech', () => {
    const node = buildPageHeroRings();
    expect(node.getAttribute('aria-hidden')).toBe('true');
    expect(node.querySelectorAll('i:not(.page-hero-rings-dot)')).toHaveLength(PAGE_HERO_RING_COUNT);
    expect(node.querySelectorAll('.page-hero-rings-dot')).toHaveLength(1);
  });
});
