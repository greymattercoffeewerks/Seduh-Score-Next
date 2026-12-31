// The green opening band of the phone audience view (V6): the event, and the one thing a person opened the page for, the
// latest result or the champion, as large as the phone allows. Format-agnostic: a format says which names and words, this
// draws them. It goes first in the format's body and joins the shell's own green chrome (viewer-shell.css).
//
// Gold marks a line that WON and nothing else; the word is always there too (the kicker, and "Winner" read aloud).
// The gold line draws itself once per result: the shell rebuilds the body on every live update, so the hero remembers what
// it last showed and stays still when only something else on the page changed.
import { el } from './dom.js';
import { buildArches } from './arches.js';

function heroLine(line, index, lead) {
  const parts = [
    el('span', { className: 'viewer-hero-name', text: line.name }),
    line.score == null
      ? null
      : el('span', { className: 'viewer-hero-score', text: String(line.score) }),
  ].filter(Boolean);
  const attrs = line.won ? { 'data-won': 'true' } : {};
  if (index > 0) return el('p', { className: 'viewer-hero-line', attrs }, parts);
  // The heading carries its own context, so a list of headings says more than a bare name.
  return el('h2', { className: 'viewer-hero-line viewer-hero-lead', attrs }, [
    ...(lead
      ? [el('span', { className: 'viewer-hero-kicker', text: lead }), document.createTextNode(' ')]
      : []),
    ...(line.won ? [el('span', { className: 'sr-only', text: 'Winner: ' })] : []),
    ...parts,
  ]);
}

/**
 * One hero per live event (make it beside the format's body, so its memory lasts across updates).
 * @returns {(shown: {
 *   eventName?: string|null, kicker?: string|null, lines?: { name: string, score?: string|number|null, won?: boolean }[],
 *   notes?: (string|Node|null)[], className?: string
 * }) => HTMLElement} `className` is a layout hook for the format
 */
export function createViewerHero() {
  let lastShown = null;
  return function buildViewerHero({ eventName, kicker, lines = [], notes = [], className = '' }) {
    const key = JSON.stringify([kicker, lines]);
    const still = key === lastShown;
    lastShown = key;
    const [first, ...rest] = lines;
    const body = [
      eventName ? el('p', { className: 'viewer-hero-event', text: eventName }) : null,
      first ? heroLine(first, 0, kicker) : null,
      first?.won ? el('span', { className: 'win-line', attrs: { 'aria-hidden': 'true' } }) : null,
      ...rest.map((line, i) => heroLine(line, i + 1)),
      ...notes
        .filter(Boolean)
        .map((note) =>
          typeof note === 'string' ? el('p', { className: 'viewer-hero-note', text: note }) : note,
        ),
    ].filter(Boolean);
    return el(
      'div',
      {
        className: `field-band viewer-hero${still ? ' is-still' : ''}${className ? ` ${className}` : ''}`,
        attrs: { 'data-surface': 'field' },
      },
      [buildArches(), el('div', { className: 'viewer-hero-inner' }, body)],
    );
  };
}
