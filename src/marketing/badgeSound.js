// The Rare badge unlock sound: a short rising chime (about a second), made here with the Web Audio API, so there is no audio
// file and nothing copied from anywhere. Rules (owner, 2026-12-23): it plays ONLY from the person's own tap, never on its own;
// it stays silent when the person turned it off or the device asks for reduced motion; the mute control sits beside the Rare unlock card, the only thing that plays.
const KEY = 'seduh-badge-sound';
const NOTES = [659.25, 783.99, 987.77, 1318.51]; // E5 G5 B5 E6, an arpeggio up

const safeStorage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

/** True unless the person muted it on this device. Default on (it only ever plays from a tap). */
export const soundEnabled = (storage = safeStorage()) => storage?.getItem(KEY) !== 'off';
export function setSoundEnabled(on, storage = safeStorage()) {
  try {
    storage?.setItem(KEY, on ? 'on' : 'off');
  } catch {
    // a device that cannot store the choice just forgets it
  }
}

/** Plays the chime. Returns true if it played. `ctxFactory` and `reducedMotion` are for tests. */
export function playRareChime({
  storage = safeStorage(),
  ctxFactory = () => new (globalThis.AudioContext ?? globalThis.webkitAudioContext)(),
  reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false,
} = {}) {
  if (!soundEnabled(storage) || reducedMotion) return false;
  try {
    const ctx = ctxFactory();
    const start = ctx.currentTime;
    NOTES.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t = start + i * 0.11;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.6);
    });
    setTimeout(() => ctx.close?.(), 1500);
    return true;
  } catch {
    return false;
  }
}
