// A redraw must never replace the box a guest is typing in: a new box starts with the cursor at the front, so the next
// letter lands before the ones already typed ("Han" + "a" reads "aHan"), and a type=email box has no selection to put back.
// So the focused text box (named by data-field) is carried over into the new screen as the same element, cursor and all.
import { withFocusPreservation } from '../../core/dom.js';

export function redrawKeepingTyping(root, draw) {
  const active = document.activeElement;
  const keep =
    active && root.contains(active) && active.matches('input[data-field], textarea[data-field]')
      ? active
      : null;
  if (!keep) return withFocusPreservation(root, draw);

  const field = keep.getAttribute('data-field');
  let start = null;
  let end = null;
  try {
    start = keep.selectionStart;
    end = keep.selectionEnd;
  } catch {
    // some input types (email) have no selection API; the element itself keeps its cursor
  }
  draw();
  const fresh = [...root.querySelectorAll('[data-field]')].find(
    (n) => n.getAttribute('data-field') === field,
  );
  if (!fresh || fresh.tagName !== keep.tagName) return undefined;
  // The new box may differ in its other attributes (placeholder, disabled); the typed value is the guest's, so it stays.
  for (const a of [...keep.attributes])
    if (!fresh.hasAttribute(a.name)) keep.removeAttribute(a.name);
  for (const a of [...fresh.attributes]) if (a.name !== 'value') keep.setAttribute(a.name, a.value);
  fresh.replaceWith(keep);
  keep.focus({ preventScroll: true });
  try {
    if (start !== null) keep.setSelectionRange(start, end);
  } catch {
    // see above
  }
  return undefined;
}
