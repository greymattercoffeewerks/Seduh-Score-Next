// Count the first whole number in a cell up (or down) to its new value, as decoration only. Standings cells are
// seldom a bare number: they read "12 pts", "3 wins", "2 played" or "6/8". Only the number part moves; the words
// around it are the cell's new words, held still ("12 pts" goes 9, 10, 11, 12 with "pts" in place; "6/8" counts the 6
// and leaves "/8"). A time ("1:23.4"), a decimal, or a cell with markup inside it (a time with its spoken form) is
// not counted and ticks instead.
//
// The cell ALREADY holds the final text when this runs, so a screen reader, a script, a copy and a test all read the
// true value at once. For one stage duration (--dur-stage) an aria-hidden overlay shows the text on its way, while
// the cell's own text is made transparent (core/rankMotion.css, .rank-counting); then the overlay goes and the real
// text is back. A fail-safe timer ends it even if the browser pauses animation frames (a hidden tab), so a score is
// never left hidden. Format-agnostic: it knows a cell and two strings, never what they count.
export const COUNT_CLASS = 'rank-counting';
export const COUNT_OVERLAY_CLASS = 'rank-count-overlay';
const FIRST_NUMBER = /\d+/;
const NOT_WHOLE = /\d[.:]\d/; // a time or a decimal

// The first whole number in a text, or null when the text is a time or a decimal (or has none).
export function countableNumber(text) {
  const t = String(text);
  if (NOT_WHOLE.test(t)) return null;
  const m = FIRST_NUMBER.exec(t);
  return m ? Number(m[0]) : null;
}

// A cell's own text, never the count-up overlay on top of it. Everything that reads a cell's value (capturing the
// board before a redraw, comparing before and after, the count itself) goes through here, so a second pass that runs
// while a count is on show reads the real number and never "7 pts6 pts".
export function cellText(cell) {
  let text = '';
  for (const node of cell.childNodes) {
    if (node.nodeType === 1 && node.classList.contains(COUNT_OVERLAY_CLASS)) continue;
    text += node.textContent;
  }
  return text;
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

// Returns true when a count started, false when it did not (nothing countable, nothing changed, markup in the cell,
// no frames to draw on): the caller then falls back to the plain tick.
export function startCountUp(cell, fromText, toText) {
  if (typeof requestAnimationFrame !== 'function') return false;
  if (cell.children.length > 0 && !cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)) return false;
  const from = countableNumber(fromText);
  const to = countableNumber(toText);
  if (from === null || to === null || from === to) return false;
  const finalText = String(toText);
  const running = cell.querySelector(`.${COUNT_OVERLAY_CLASS}`);
  // One overlay per cell: a count already on its way to this same text is left alone (a second redraw layer asking
  // for the same thing); one going elsewhere is replaced.
  if (running?.dataset.countTo === finalText) return true;
  running?.remove();
  const overlay = document.createElement('span');
  overlay.className = COUNT_OVERLAY_CLASS;
  overlay.setAttribute('aria-hidden', 'true');
  overlay.dataset.countTo = finalText;
  const draw = (n) => {
    overlay.textContent = finalText.replace(FIRST_NUMBER, String(n));
  };
  draw(from);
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
    // A frame's time can be a hair BEFORE the start (frame clocks and performance.now() are read at different
    // moments), which would make t negative and the number run below where it began: clamp both ends.
    const t = Math.min(1, Math.max(0, (now - started) / duration));
    const eased = 1 - (1 - t) ** 3;
    draw(Math.round(from + (to - from) * eased));
    if (t < 1 && cell.isConnected) requestAnimationFrame(frame);
    else finish();
  }
  requestAnimationFrame(frame);
  setTimeout(finish, duration + 150);
  return true;
}
