// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The "didn't come" labels are whole sentences. At 360px a three-column grid with no-wrap labels cut them off; this pins
// the layout that replaced it (one column, wrapping text), since a jsdom test cannot measure a phone screen.
const css = readFileSync(new URL('./eventScreen.css', import.meta.url), 'utf8');
const rule = (selector) => {
  const start = css.indexOf(`${selector} {`);
  expect(start, `${selector} is styled`).toBeGreaterThan(-1);
  return css.slice(start, css.indexOf('}', start));
};

describe('Liga organiser screen CSS', () => {
  it('the absence buttons sit in one column', () => {
    expect(rule('.liga-absent-row')).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\)\s*;/);
  });
  it('and their labels wrap instead of being clipped', () => {
    const r = rule('.liga-absent-row .liga-pick');
    expect(r).toMatch(/white-space:\s*normal/);
    expect(r).toMatch(/overflow:\s*visible/);
  });
});
