import { describe, it, expect } from 'vitest';
import { limitsFor, checkJoin, checkSamples, TIERS, MAX_SAMPLES_SETTING } from './limits.js';

describe('limits', () => {
  it('uses the owner numbers: Community 20 guests and 4 samples, paid 60 and 12', () => {
    expect(TIERS.community).toMatchObject({ guests: 20, samples: 4 });
    expect(TIERS.session).toMatchObject({ guests: 60, samples: 12 });
  });
  it('an unknown tier gets the free limits, never the paid ones', () => {
    expect(limitsFor('nonsense').guests).toBe(20);
  });
  it('allows up to 20 samples as a setting but not 21', () => {
    expect(limitsFor('session', { samples: 20 }).samples).toBe(20);
    expect(limitsFor('session', { samples: 21 }).samples).toBe(MAX_SAMPLES_SETTING);
  });
  it('a bad override falls back to the tier number', () => {
    expect(limitsFor('session', { guests: -3, samples: 'x' })).toMatchObject({
      guests: 60,
      samples: 12,
    });
  });
  it('the guest after the limit is refused, the last allowed one is not', () => {
    const l = limitsFor('community');
    expect(checkJoin(l, 19).ok).toBe(true);
    expect(checkJoin(l, 20)).toEqual({ ok: false, reason: 'guests_full' });
  });
  it('sample counts: none is refused, over the limit is refused', () => {
    const l = limitsFor('community');
    expect(checkSamples(l, 0).reason).toBe('no_samples');
    expect(checkSamples(l, 4).ok).toBe(true);
    expect(checkSamples(l, 5).reason).toBe('too_many_samples');
  });
  it('free tier has no buying interest, contact list or own look', () => {
    expect(TIERS.community).toMatchObject({
      buyInterest: false,
      contactList: false,
      ownLook: false,
    });
  });
});
