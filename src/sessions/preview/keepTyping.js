// A redraw that really has to happen (the host opened a cup, the guest tapped a choice) rebuilds the screen. The box a
// guest is typing in is rebuilt too, with its text from `ui` (the screen's own state), so nothing is lost: every handler
// reads `ui`, never an element. What a rebuild would otherwise lose is the cursor, which is put back at the end of the text.
import { withFocusPreservation } from '../../core/dom.js';

export function redrawKeepingCaret(root, draw) {
  withFocusPreservation(root, draw);
  const now = document.activeElement;
  if (!now || !root.contains(now) || !now.matches('input[data-field]')) return;
  const v = now.value;
  try {
    now.setSelectionRange(v.length, v.length);
  } catch {
    // type=email has no selection API: writing the value again leaves the cursor at the end
    now.value = '';
    now.value = v;
  }
}
