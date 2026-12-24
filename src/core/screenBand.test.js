import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const BAND = read('./screenBand.css');
const FIELD = read('../ui/tokens/field.css');

// The declarations of the first rule whose selector ends the given text.
function declarations(css, selector) {
  const start = css.indexOf('{', css.indexOf(selector));
  const body = css.slice(start + 1, css.indexOf('}', start));
  return Object.fromEntries(
    [...body.matchAll(/(--color-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]),
  );
}

describe('screenBand.css: the working screens carry the field surface by hand', () => {
  it('day: every colour it sets is the field surface own value', () => {
    const band = declarations(BAND, '.app-shell-outlet\n    :is(');
    const field = declarations(FIELD, "[data-surface='field'] {");
    // The focus ring is an alias of the strong border there.
    field['--color-focus-ring'] = field['--color-border-strong'];
    expect(Object.keys(band)).toHaveLength(9);
    for (const [name, value] of Object.entries(band))
      expect([name, field[name]]).toEqual([name, value]);
  });

  it('night: the deeper green, same as the field surface inside a night page', () => {
    const band = declarations(BAND, "[data-surface='stage']\n    .app-shell-outlet");
    const field = declarations(FIELD, "[data-surface='stage'] [data-surface='field'] {");
    expect(Object.keys(band)).toEqual(['--color-canvas', '--color-arch']);
    for (const [name, value] of Object.entries(band))
      expect([name, field[name]]).toEqual([name, value]);
  });

  it('pulls up by exactly the room above the title, normal and compact, so it never covers the links above', () => {
    const COMPONENTS = read('../ui/tokens/components.css');
    expect(COMPONENTS).toMatch(/\.screen-container \{[^}]*padding: var\(--space-5\)/);
    expect(COMPONENTS).toMatch(
      /\.screen-container\[data-density='compact'\] \{[^}]*padding-block: var\(--density-card-pad\)/,
    );
    const pulls = [...BAND.matchAll(/margin-block-start: calc\(-1 \* var\((--[\w-]+)\)\)/g)];
    expect(pulls.map((m) => m[1])).toEqual(['--space-5', '--density-card-pad']);
  });

  it('never prints: light words on white paper would vanish', () => {
    expect(
      BAND.replace(/\/\*[\s\S]*?\*\//g, '')
        .trim()
        .startsWith('@media screen {'),
    ).toBe(true);
  });

  it('is the last stylesheet the console loads, so a screen cannot restyle the band by accident', () => {
    const sheets = [
      ...read('../../app/index.html').matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
    ];
    expect(sheets.at(-1)[1]).toBe('/src/core/screenBand.css');
  });
});
