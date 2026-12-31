import { describe, expect, it } from 'vitest';
import { bruneiDay, claimConfetti, confettiDayOpen, makePieces } from './newYearConfetti.js';

const at = (iso) => new Date(iso);
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};

describe('New Year confetti window (Brunei time)', () => {
  it('opens at midnight 1 January in Brunei, i.e. 16:00 UTC on 31 December', () => {
    expect(confettiDayOpen(at('2026-12-31T15:59:00Z'))).toBe(false);
    expect(confettiDayOpen(at('2026-12-31T16:00:00Z'))).toBe(true);
  });
  it('closes at the end of 5 January in Brunei', () => {
    expect(bruneiDay(at('2027-01-05T15:59:00Z'))).toBe('2027-01-05');
    expect(confettiDayOpen(at('2027-01-05T15:59:00Z'))).toBe(true);
    expect(confettiDayOpen(at('2027-01-05T16:00:00Z'))).toBe(false);
  });
});

describe('claimConfetti', () => {
  const now = at('2027-01-02T04:00:00Z');
  it('plays once per day, then stays quiet on reload', () => {
    const storage = memory();
    expect(claimConfetti({ now, storage })).toBe(true);
    expect(claimConfetti({ now, storage })).toBe(false);
    expect(claimConfetti({ now: at('2027-01-03T04:00:00Z'), storage })).toBe(true);
  });
  it('never plays for reduced motion, and does not use up the day', () => {
    const storage = memory();
    expect(claimConfetti({ now, storage, reducedMotion: true })).toBe(false);
    expect(claimConfetti({ now, storage })).toBe(true);
  });
  it('never plays outside the window', () => {
    expect(claimConfetti({ now: at('2027-01-06T04:00:00Z'), storage: memory() })).toBe(false);
  });
  it('plays when storage is blocked', () => {
    const storage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {},
    };
    expect(claimConfetti({ now, storage })).toBe(true);
  });
});

describe('makePieces', () => {
  it('makes the asked count, inside the width', () => {
    const p = makePieces(10, 400, () => 0.5);
    expect(p).toHaveLength(10);
    expect(p.every((x) => x.x >= 0 && x.x <= 400)).toBe(true);
  });
});
