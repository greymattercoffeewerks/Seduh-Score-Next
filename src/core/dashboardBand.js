// The green opening band of an event dashboard (V6): what the event is, the ONE next step with its button, and the run
// sheet as a single line under it. Everything below the band stays calm, because people are working there.
// Format-agnostic: the format hands over its words and the parts core/runSheet.js and core/runStrip.js already built.
// Styled in dashboardBand.css (`.ok-band*`, `.ok-dash`).
import { el } from './dom.js';
import { buildArches } from './arches.js';

/**
 * @param {{
 *   heading: { id: string, text: string }, meta?: string|Node|null, fresh?: HTMLElement|null,
 *   aside?: HTMLElement|null, next?: HTMLElement|null, strip?: HTMLElement|null
 * }} parts `fresh` is the freshness slot, `aside` a quiet control beside the name, `next` the next-step card, `strip`
 *   the run strip
 * @returns {HTMLElement}
 */
export function buildDashboardBand({ heading, meta, fresh, aside, next, strip }) {
  const metaLine =
    typeof meta === 'string' ? el('p', { className: 'ok-band-meta', text: meta }) : meta;
  const names = [
    fresh ? el('div', { className: 'ok-band-fresh' }, [fresh]) : null,
    el('h1', {
      className: 'ok-band-title',
      id: heading.id,
      text: heading.text,
      attrs: { tabindex: '-1' },
    }),
    metaLine,
  ].filter(Boolean);
  const head = el(
    'div',
    { className: 'ok-band-head' },
    [el('div', { className: 'ok-band-names' }, names), aside].filter(Boolean),
  );
  return el('header', { className: 'field-band ok-band', attrs: { 'data-surface': 'field' } }, [
    buildArches(),
    el('div', { className: 'ok-band-inner' }, [head, next, strip].filter(Boolean)),
  ]);
}

// The phase cards say each phase a second time, with its own action and reason: kept, folded away under the band's line.
// Open by itself when a phase is blocked, because the card holds the reason. A dashboard makes one folder and calls it on
// every repaint, so a person's own open or close survives the repaint.
export function createPhaseFold() {
  let chosen = null;
  return function foldPhases(runSection, phases) {
    const summary = el('summary', {
      className: 'tap-target',
      text: 'All phases, with their actions',
    });
    const fold = el('details', { className: 'ok-allphases' }, [summary, runSection]);
    fold.open = chosen ?? phases.some((p) => p.status === 'blocked');
    summary.addEventListener('click', () => {
      chosen = !fold.open; // the click is what flips it, just after this runs
    });
    return fold;
  };
}
