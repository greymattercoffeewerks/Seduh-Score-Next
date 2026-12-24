import { describe, expect, it } from 'vitest';
import { buildTableSearch, rowMatches } from './tableSearch.js';

function setup() {
  const scope = document.createElement('div');
  scope.innerHTML = `
    <table><tbody data-search-group><tr data-search-row><td>Cup Taster heats</td></tr><tr data-search-row><td>BTC prelims</td></tr></tbody>
    <tbody data-search-group><tr data-search-row><td>Printed sheet</td></tr></tbody></table>`;
  const box = buildTableSearch({ scope, label: 'Search', placeholder: 'Search', noun: 'rows' });
  document.body.append(scope, box);
  const input = box.querySelector('input');
  const type = (value) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  };
  return { scope, box, type };
}

describe('rowMatches', () => {
  it('needs every word, ignores case, and matches everything when empty', () => {
    expect(rowMatches('Cup Taster heats', 'taster HEATS')).toBe(true);
    expect(rowMatches('Cup Taster heats', 'taster btc')).toBe(false);
    expect(rowMatches('anything', '   ')).toBe(true);
  });
});

describe('buildTableSearch', () => {
  it('hides rows that do not match and a group left with no rows, and counts what remains', () => {
    const { scope, box, type } = setup();
    type('btc');
    const rows = [...scope.querySelectorAll('[data-search-row]')];
    expect(rows.map((r) => r.hidden)).toEqual([true, false, true]);
    expect([...scope.querySelectorAll('[data-search-group]')].map((g) => g.hidden)).toEqual([
      false,
      true,
    ]);
    expect(box.querySelector('[role="status"]').textContent).toBe('1 of 3 rows');
  });

  it('shows everything again when the box is cleared', () => {
    const { scope, box, type } = setup();
    type('btc');
    type('');
    expect(scope.querySelectorAll('[hidden]')).toHaveLength(0);
    expect(box.querySelector('[role="status"]').textContent).toBe('');
  });

  it('labels the field for assistive tech', () => {
    const { box } = setup();
    expect(box.querySelector('label').getAttribute('for')).toBe(box.querySelector('input').id);
  });

  it('searches only the named visible part of a row and ignores button text', () => {
    const scope = document.createElement('div');
    scope.innerHTML = `<div data-search-row><p data-search-main>Bandung Open <button>Details</button></p><p>How it was scored</p></div>`;
    const box = buildTableSearch({ scope, label: 'S', placeholder: 'S' });
    document.body.append(scope, box);
    const input = box.querySelector('input');
    const row = scope.firstElementChild;
    for (const [value, hidden] of [
      ['scored', true],
      ['details', true],
      ['bandung', false],
    ]) {
      input.value = value;
      input.dispatchEvent(new Event('input'));
      expect(row.hidden).toBe(hidden);
    }
  });

  it('does not count rows that a filter chip hides', () => {
    const { scope, box, type } = setup();
    scope.querySelectorAll('[data-search-row]')[2].setAttribute('data-chip-hidden', '');
    type('p');
    expect(box.querySelector('[role="status"]').textContent).toMatch(/of 2 rows$/);
  });

  it('re-counts when a filter chip changes after a search was typed, and says plainly when nothing matches', () => {
    const { scope, box, type } = setup();
    type('btc');
    expect(box.querySelector('[role="status"]').textContent).toBe('1 of 3 rows');
    // A chip hides the only matching row's group, then announces itself.
    scope.querySelectorAll('[data-search-row]')[1].setAttribute('data-chip-hidden', '');
    document.dispatchEvent(new CustomEvent('chipfilterchange'));
    expect(box.querySelector('[role="status"]').textContent).toBe('No rows match.');
  });

  it('says plainly when a search matches nothing', () => {
    const { box, type } = setup();
    type('zzz');
    expect(box.querySelector('[role="status"]').textContent).toBe('No rows match.');
  });
});
