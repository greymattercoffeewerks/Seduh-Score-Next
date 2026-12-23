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
  it('the screen has its own width, so a flex-column parent cannot size it to the table', () => {
    const r = rule('.liga-screen');
    expect(r).toMatch(/width:\s*100%/);
    expect(r).toMatch(/box-sizing:\s*border-box/);
  });
  it('the table is compact and its name column can shrink, so six columns fit a 360px phone', () => {
    expect(rule('.liga-table')).toMatch(/font-size:\s*var\(--text-sm\)/);
    const name = rule(".liga-table th[scope='row']");
    const min = Number(name.match(/min-width:\s*([\d.]+)rem/)?.[1]);
    expect(min).toBeLessThanOrEqual(5);
  });
  it('a vote tile ends a too-long name with an ellipsis instead of cutting a letter', () => {
    const r = rule('.liga-cup-name');
    expect(r).toMatch(/max-width:\s*100%/);
    expect(r).toMatch(/text-overflow:\s*ellipsis/);
    expect(r).toMatch(/overflow:\s*hidden/);
  });
});
