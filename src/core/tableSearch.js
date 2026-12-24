// A search box for a table of rows (Pricing's feature matrix, the Results archive). It hides the rows that do not contain
// what was typed, hides a group whose rows are all hidden, and says how many remain in a polite live region. The page
// marks what is searchable: `data-search-row` on a row, `data-search-group` on a container of rows (a table body). The
// A row may name the part of it that is searched with `data-search-main` (the visible line, not a collapsed detail
// panel), and buttons are never searched. The rows stay in the DOM, only `hidden` changes, so nothing is rebuilt and printing or copying is unaffected. Format-agnostic.
import { el } from './dom.js';

let counter = 0;

function searchableText(row) {
  const part = row.querySelector('[data-search-main]') ?? row;
  const copy = part.cloneNode(true);
  for (const button of copy.querySelectorAll('button')) button.remove();
  return copy.textContent;
}

/** Pure. Does a row's text contain every word of the query (case-insensitive)? An empty query matches everything. */
export function rowMatches(text, query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const hay = String(text).toLowerCase();
  return words.every((word) => hay.includes(word));
}

/**
 * @param {{ scope: HTMLElement, label: string, placeholder: string, noun?: string }} options
 *   `scope` holds the rows; `label` names the field for assistive tech; `noun` is what the count counts ("results").
 * @returns {HTMLElement}
 */
export function buildTableSearch({ scope, label, placeholder, noun = 'results' }) {
  counter += 1;
  const id = `table-search-${counter}`;
  const status = el('p', {
    className: 'table-search-count',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const input = el('input', {
    className: 'table-search-input',
    id,
    attrs: { type: 'search', placeholder, autocomplete: 'off', spellcheck: 'false' },
  });

  function apply() {
    const query = input.value;
    // A row a filter chip hides is not part of what the count describes.
    const rows = [...scope.querySelectorAll('[data-search-row]:not([data-chip-hidden])')];
    let shown = 0;
    for (const row of rows) {
      const match = rowMatches(searchableText(row), query);
      row.hidden = !match;
      if (match) shown += 1;
    }
    for (const group of scope.querySelectorAll('[data-search-group]')) {
      group.hidden = !group.querySelector('[data-search-row]:not([hidden])');
    }
    if (shown === 0 && rows.length > 0 && query.trim()) status.textContent = `No ${noun} match.`;
    else if (rows.length === 0) status.textContent = query.trim() ? `No ${noun} match.` : '';
    else status.textContent = query.trim() ? `${shown} of ${rows.length} ${noun}` : '';
  }
  input.addEventListener('input', apply);
  // A filter chip changed what is visible: recount, so the status never describes rows that are gone.
  document.addEventListener('chipfilterchange', apply);

  return el('div', { className: 'table-search' }, [
    el('label', { className: 'sr-only', attrs: { for: id }, text: label }),
    input,
    status,
  ]);
}
