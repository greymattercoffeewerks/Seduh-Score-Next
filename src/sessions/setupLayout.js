// The shape of the host's setup page, shared by the real page (live/liveHost.js) and the sample page
// (preview/hostScreen.js) so one look serves both. It builds markup only: every control, label and value is the
// caller's. Desktop reads as two columns, the night on the left in the order a host does it (1 set up, 2 cups) and a
// rail on the right with the plan's limits and the one thing to press; a phone stacks them in that order.
import { el } from '../core/dom.js';

/** A numbered step heading: the number is the stage, the hint says what belongs in it. No number: a plain heading. */
export function stepHead(n, title, hint) {
  return el('header', { className: n == null ? 'step-head plain' : 'step-head' }, [
    ...(n == null
      ? []
      : [el('span', { className: 'step-n', text: String(n), attrs: { 'aria-hidden': 'true' } })]),
    el('h2', { text: title }),
    ...(hint ? [el('p', { className: 'muted', text: hint })] : []),
  ]);
}

/** The night's choices, in a grid that keeps every field on a shared left edge. `wide` spans both columns. */
export function setupFields(fields) {
  return el('div', { className: 'setup-fields' }, fields);
}

/** One cup: its letter in a gutter of its own, its name first, its optional details in a row under it. */
export function cupRow(letter, nameField, detailFields) {
  return el('li', { className: 'cup-row' }, [
    el('span', { className: 'cup-mark', text: letter, attrs: { 'aria-hidden': 'true' } }),
    el('div', { className: 'cup-body' }, [
      el('span', { className: 'cup-title', text: `Cup ${letter}` }),
      nameField,
      el('div', { className: 'cup-details' }, detailFields),
    ]),
  ]);
}

export const cupList = (rows) => el('ol', { className: 'cup-list' }, rows);

/** Label and value pairs in a ruled list: labels on the left, values right-aligned. */
export function facts(pairs) {
  const dl = el('dl', { className: 'facts' });
  for (const [label, value] of pairs) {
    dl.append(
      el('div', { className: 'fact' }, [
        el('dt', { className: 'muted', text: label }),
        el('dd', { text: value }),
      ]),
    );
  }
  return dl;
}

/** Update a facts list in place, so the host's choices show on the rail as they make them. */
export function setFacts(dl, pairs) {
  dl.replaceWith(facts(pairs));
}

export function setupGrid(main, rail) {
  return el('div', { className: 'setup-grid' }, [
    el('div', { className: 'setup-main' }, main),
    el('aside', { className: 'setup-rail', attrs: { 'aria-label': 'Plan and next step' } }, rail),
  ]);
}
