import { describe, expect, it } from 'vitest';
import { buildChipFilter } from './chipFilter.js';

function setup() {
  const scope = document.createElement('div');
  scope.innerHTML = `<p data-chip="a">A</p><p data-chip="b">B</p><p data-chip="a b">AB</p><p>always</p>`;
  const bar = buildChipFilter({
    scope,
    label: 'Filter',
    chips: [
      { value: 'a', label: 'Alpha' },
      { value: 'b', label: 'Beta' },
    ],
  });
  document.body.append(scope, bar);
  const [all, alpha, beta] = bar.querySelectorAll('button');
  const hidden = () => [...scope.children].map((n) => n.hasAttribute('data-chip-hidden'));
  return { all, alpha, beta, hidden, bar };
}

describe('buildChipFilter', () => {
  it('starts on All with nothing hidden', () => {
    const { all, hidden } = setup();
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(hidden()).toEqual([false, false, false, false]);
  });

  it('hides what does not carry the chosen value, accepts a space-separated list, and never hides unmarked nodes', () => {
    const { alpha, hidden } = setup();
    alpha.click();
    expect(hidden()).toEqual([false, true, false, false]);
  });

  it('presses one chip at a time and All restores everything', () => {
    const { all, alpha, beta, hidden } = setup();
    alpha.click();
    beta.click();
    expect(alpha.getAttribute('aria-pressed')).toBe('false');
    expect(beta.getAttribute('aria-pressed')).toBe('true');
    expect(hidden()).toEqual([true, false, false, false]);
    all.click();
    expect(hidden()).toEqual([false, false, false, false]);
  });

  it('names the group for assistive tech', () => {
    expect(setup().bar.querySelector('[role="group"]').getAttribute('aria-label')).toBe('Filter');
  });

  it('announces the change so a search box can recount', () => {
    const { alpha } = setup();
    let heard = 0;
    document.addEventListener('chipfilterchange', () => (heard += 1));
    alpha.click();
    expect(heard).toBe(1);
  });
});
