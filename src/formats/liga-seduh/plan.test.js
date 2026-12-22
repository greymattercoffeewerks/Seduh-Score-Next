import { describe, it, expect } from 'vitest';
import { planSetup, planWords, playableRounds, COMMUNITY_CAP } from './plan.js';

describe('planSetup', () => {
  it('9 brewers: three groups of three a round, no duos', () => {
    const p = planSetup({ brewers: 9, rounds: 3 });
    expect(p).toMatchObject({ ok: true, triads: 3, duos: 0, matchesPerRound: 3, matches: 9 });
  });
  it('8 brewers: two duos and two groups of three; the duo sentence says why', () => {
    const p = planSetup({ brewers: 8, rounds: 3 });
    expect(p).toMatchObject({ ok: true, triads: 2, duos: 1 });
    expect(planWords(p, 8).notes.join(' ')).toMatch(/duo/);
  });
  it('asks for more rounds than the field can play: says how many it can', () => {
    const p = planSetup({ brewers: 5, rounds: 3 });
    expect(p.ok).toBe(false);
    expect(p.reason).toBe('too_many_rounds');
    expect(planWords(p, 5).headline).toMatch(/up to \d round/);
  });
  it('under 2 brewers there is nothing to plan', () => {
    expect(planSetup({ brewers: 1, rounds: 1 }).reason).toBe('too_few');
  });
  it('flags a field over the plan cap', () => {
    const p = planSetup({ brewers: COMMUNITY_CAP + 1, rounds: 1, cap: COMMUNITY_CAP });
    expect(p.flags.some((f) => f.code === 'over_cap')).toBe(true);
  });
  it('4 brewers can play 3 rounds (everyone meets once)', () => {
    expect(playableRounds(4)).toBe(3);
  });
});
