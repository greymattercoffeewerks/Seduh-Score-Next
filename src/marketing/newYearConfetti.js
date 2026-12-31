// A one-off New Year burst on the public landing page, 1 to 5 January 2027 (Brunei time). It switches itself off
// after the 5th, so nothing needs removing. One short burst per visitor per day, never for reduced motion, never
// in the prerender, and the canvas ignores taps and scrolling. No library: ~60 particles on one canvas.
// Colours come from the design tokens at play time (no hex here, tokenDrift scans stylesheets only but the rule holds).

export const CONFETTI_FIRST_DAY = '2027-01-01';
export const CONFETTI_LAST_DAY = '2027-01-05';
const KEY_PREFIX = 'seduh.newyear-confetti.';
const DURATION_MS = 2800;
const COUNT = 70;
const TOKENS = [
  '--clr-gold-300',
  '--clr-gold-500',
  '--clr-teal-300',
  '--clr-teal-500',
  '--clr-petrol-50',
];

/** The calendar day in Brunei (UTC+8, no daylight saving) as YYYY-MM-DD. */
export function bruneiDay(now = new Date()) {
  return new Date(now.getTime() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

export function confettiDayOpen(now = new Date()) {
  const day = bruneiDay(now);
  return day >= CONFETTI_FIRST_DAY && day <= CONFETTI_LAST_DAY;
}

/** True when the burst should play now; claims today's slot so a reload the same day stays quiet. */
export function claimConfetti({ now = new Date(), storage, reducedMotion = false } = {}) {
  if (reducedMotion || !confettiDayOpen(now)) return false;
  const key = KEY_PREFIX + bruneiDay(now);
  try {
    if (storage?.getItem(key)) return false;
    storage?.setItem(key, '1');
  } catch {
    // Blocked storage: play, once for this page load.
  }
  return true;
}

export function makePieces(count, width, random = Math.random) {
  return Array.from({ length: count }, () => ({
    x: width * (0.15 + random() * 0.7),
    y: -10 - random() * 40,
    vx: (random() - 0.5) * 5,
    vy: 2 + random() * 3.5,
    size: 5 + random() * 6,
    spin: random() * Math.PI,
    spinSpeed: (random() - 0.5) * 0.3,
    colour: Math.floor(random() * TOKENS.length),
  }));
}

export function playConfetti(doc = document, win = window) {
  const canvas = doc.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '50',
  });
  const dpr = Math.min(win.devicePixelRatio || 1, 2);
  const w = win.innerWidth;
  const h = win.innerHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const style = win.getComputedStyle(doc.documentElement);
  const colours = TOKENS.map((t) => style.getPropertyValue(t).trim() || 'currentColor');
  const pieces = makePieces(COUNT, w);
  doc.body.appendChild(canvas);
  const start = win.performance.now();
  const frame = (nowMs) => {
    const t = nowMs - start;
    if (t > DURATION_MS) {
      canvas.remove();
      return;
    }
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = Math.min(1, (DURATION_MS - t) / 700);
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.06;
      p.spin += p.spinSpeed;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin);
      ctx.fillStyle = colours[p.colour];
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      ctx.restore();
    }
    win.requestAnimationFrame(frame);
  };
  win.requestAnimationFrame(frame);
}

/** Wire-up for main.js: waits for the page to settle so it never competes with first load. */
export function maybeStartNewYearConfetti(win = window, doc = document) {
  let storage = null;
  try {
    storage = win.localStorage;
  } catch {
    storage = null;
  }
  const reducedMotion = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  if (!claimConfetti({ storage, reducedMotion })) return;
  const go = () => win.setTimeout(() => playConfetti(doc, win), 600);
  if (doc.readyState === 'complete') go();
  else win.addEventListener('load', go, { once: true });
}
