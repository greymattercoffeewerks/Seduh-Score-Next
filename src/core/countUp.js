// Count a whole number up (or down) to its new value, as decoration only. The cell ALREADY holds the final text when
// this runs, so a screen reader, a script, a copy and a test all read the true number at once. For one stage
// duration (--dur-stage) an aria-hidden overlay shows the number on its way, while the cell's own text is made
// transparent (core/rankMotion.css, .rank-counting); then the overlay goes and the real text is back. A fail-safe
// timer ends it even if the browser pauses animation frames (a hidden tab), so a score is never left hidden.
// Format-agnostic: it knows a cell and two integers, never what they count.
export const COUNT_CLASS = 'rank-counting';
export const COUNT_OVERLAY_CLASS = 'rank-count-overlay';
const WHOLE = /^-?\d+$/;

export function isWholeNumber(text) {
  return WHOLE.test(String(text).trim());
}

function stageMs(cell) {
  const raw = getComputedStyle(cell).getPropertyValue('--dur-stage').trim();
  const ms = raw.endsWith('ms')
    ? parseFloat(raw)
    : raw.endsWith('s')
      ? parseFloat(raw) * 1000
      : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : 420;
}

// Returns true when a count started, false when it did not (not whole numbers, nothing changed, no frames to
// draw on): the caller then falls back to the plain tick.
export function startCountUp(cell, fromText, toText) {
  if (typeof requestAnimationFrame !== 'function') return false;
  if (!isWholeNumber(fromText) || !isWholeNumber(toText)) return false;
  const from = Number(fromText.trim());
  const to = Number(toText.trim());
  if (from === to) return false;
  cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)?.remove(); // a count still running is replaced
  const overlay = document.createElement('span');
  overlay.className = COUNT_OVERLAY_CLASS;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.textContent = String(from);
  cell.append(overlay);
  cell.classList.add(COUNT_CLASS);
  const duration = stageMs(cell);
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    overlay.remove();
    cell.classList.remove(COUNT_CLASS);
  }
  const started = performance.now();
  function frame(now) {
    if (finished) return;
    const t = Math.min(1, (now - started) / duration);
    const eased = 1 - (1 - t) ** 3;
    overlay.textContent = String(Math.round(from + (to - from) * eased));
    if (t < 1 && cell.isConnected) requestAnimationFrame(frame);
    else finish();
  }
  requestAnimationFrame(frame);
  setTimeout(finish, duration + 150);
  return true;
}
