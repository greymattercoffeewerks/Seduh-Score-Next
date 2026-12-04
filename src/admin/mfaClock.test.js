import { describe, it, expect } from 'vitest';
import { totpStartMs, windowState, WINDOW_MS } from './mfaClock.js';

const token = (payload) => {
  const b64 = (o) =>
    btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`;
};

describe('totpStartMs', () => {
  it('is the NEWEST totp entry in amr, in ms', () => {
    const t = token({
      amr: [
        { method: 'password', timestamp: 1000 },
        { method: 'totp', timestamp: 1500 },
        { method: 'totp', timestamp: 2000 },
      ],
    });
    expect(totpStartMs(t)).toBe(2_000_000);
  });
  it('is null for no totp entry, a bad entry, a bad token or nothing', () => {
    expect(totpStartMs(token({ amr: [{ method: 'password', timestamp: 1 }] }))).toBeNull();
    expect(totpStartMs(token({ amr: [{ method: 'totp', timestamp: 'x' }, 'totp'] }))).toBeNull();
    expect(totpStartMs(token({}))).toBeNull();
    expect(totpStartMs('nonsense')).toBeNull();
    expect(totpStartMs(null)).toBeNull();
  });
});

describe('windowState', () => {
  const start = 1_000_000;
  it('counts the 60-minute window down', () => {
    const s = windowState(start, start + 12 * 60 * 1000 + 48 * 1000);
    expect(s.clock).toBe('47:12');
    expect(s.warn).toBe(false);
    expect(s.over).toBe(false);
    expect(s.fraction).toBeCloseTo(47.2 / 60, 3);
  });
  it('warns at five minutes and is over at zero', () => {
    expect(windowState(start, start + WINDOW_MS - 5 * 60 * 1000).warn).toBe(true);
    expect(windowState(start, start + WINDOW_MS - 5 * 60 * 1000 - 1).warn).toBe(false);
    const over = windowState(start, start + WINDOW_MS + 5000);
    expect(over.over).toBe(true);
    expect(over.warn).toBe(false);
    expect(over.clock).toBe('00:00');
  });
  it('never reads more than the whole window (a clock that is behind)', () => {
    expect(windowState(start, start - 5000).fraction).toBe(1);
  });
});
