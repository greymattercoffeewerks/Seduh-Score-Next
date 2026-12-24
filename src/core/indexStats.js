// The numbers under a public index page's headline: a few big figures, each with a short label ("03 live formats").
// Plain text, so they read as written to assistive tech. Format-agnostic: the caller supplies the figures.
import { el } from './dom.js';

/** @param {{ value: string, label: string }[]} items */
export function buildIndexStats(items) {
  return el(
    'dl',
    { className: 'index-stats' },
    items.map((item) =>
      el('div', { className: 'index-stat' }, [
        el('dt', { className: 'index-stat-label', text: item.label }),
        el('dd', { className: 'index-stat-value tabular-nums', text: item.value }),
      ]),
    ),
  );
}
