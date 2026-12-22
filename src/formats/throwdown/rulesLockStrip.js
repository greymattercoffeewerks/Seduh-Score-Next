import { el } from '../../core/dom.js';

// Read only. The organiser screen can supply this once the rules snapshot exists.
export function rulesLockStrip(state) {
  if (typeof state?.locked !== 'boolean') return null;
  const heading = el('strong', { text: state.locked ? 'Rules locked' : 'Rules unlocked' });
  const children = [heading];
  if (state.locked) {
    if (state.lockedBy) children.push(el('span', { text: 'Locked by ' + state.lockedBy }));
    if (state.lockedAt)
      children.push(el('time', { text: state.lockedAt, attrs: { datetime: state.lockedAt } }));
    children.push(
      el('p', {
        className: 'td-note',
        text: 'Unlock the rules before changing the bracket settings.',
      }),
    );
  }
  return el(
    'div',
    {
      className: 'card td-card td-rules-lock',
      attrs: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
    },
    children,
  );
}
