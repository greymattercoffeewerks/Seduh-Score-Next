// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { playRareChime, setSoundEnabled, soundEnabled } from './badgeSound.js';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
};
function fakeAudio() {
  const made = [];
  const ctx = {
    currentTime: 0,
    destination: {},
    close: vi.fn(),
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: vi.fn(),
    }),
    createOscillator: () => {
      const o = { frequency: {}, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      made.push(o);
      return o;
    },
  };
  return { ctx, made };
}

describe('the Rare unlock chime', () => {
  it('plays four notes from a tap when the sound is on and motion is allowed', () => {
    const { ctx, made } = fakeAudio();
    expect(playRareChime({ storage: memory(), ctxFactory: () => ctx, reducedMotion: false })).toBe(
      true,
    );
    expect(made).toHaveLength(4);
  });
  it('is silent when the person turned it off', () => {
    const storage = memory();
    setSoundEnabled(false, storage);
    const factory = vi.fn();
    expect(soundEnabled(storage)).toBe(false);
    expect(playRareChime({ storage, ctxFactory: factory, reducedMotion: false })).toBe(false);
    expect(factory).not.toHaveBeenCalled();
    setSoundEnabled(true, storage);
    expect(soundEnabled(storage)).toBe(true);
  });
  it('is silent under reduced motion, and a device with no audio does not throw', () => {
    const factory = vi.fn();
    expect(playRareChime({ storage: memory(), ctxFactory: factory, reducedMotion: true })).toBe(
      false,
    );
    expect(factory).not.toHaveBeenCalled();
    expect(
      playRareChime({
        storage: memory(),
        ctxFactory: () => {
          throw new Error('no audio');
        },
        reducedMotion: false,
      }),
    ).toBe(false);
  });
  it('defaults to on and survives a storage that throws', () => {
    expect(soundEnabled(memory())).toBe(true);
    expect(() =>
      setSoundEnabled(true, {
        setItem() {
          throw new Error('full');
        },
      }),
    ).not.toThrow();
  });
});
