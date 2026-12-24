// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  TOKEN_FILES,
  contextMap,
  customProps,
  readText,
  resolve,
  rules,
} from './tokenResolver.testkit.js';

// The field (Petrol RON 98): the green opening band. Text must reach 4.5:1 on the ground AND on the arches behind it,
// because a headline crosses them, on a day page and on a night one (DESIGN.md "Petrol RON 98").
const files = TOKEN_FILES.map(readText);
const channel = (hex, i) => {
  const v = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex) =>
  0.2126 * channel(hex, 0) + 0.7152 * channel(hex, 1) + 0.0722 * channel(hex, 2);
const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const GROUNDS = ['--color-canvas', '--color-surface', '--color-surface-sunken', '--color-arch'];
const INKS = [
  '--color-text',
  '--color-text-secondary',
  '--color-text-muted',
  '--color-accent',
  '--color-gold',
  '--color-danger',
  '--color-success',
  '--color-warning',
];

describe.each(['field', 'field-night'])('the %s surface', (context) => {
  const map = contextMap(files, context);
  const colour = (name) => resolve(`var(${name})`, map);

  it.each(INKS)('%s reads at 4.5:1 or better on every ground, the arches included', (ink) => {
    for (const ground of GROUNDS)
      expect(ratio(colour(ink), colour(ground)), ground).toBeGreaterThanOrEqual(4.5);
  });
  it('a filled button, a selected row and a gold fill keep readable text', () => {
    for (const [ink, fill] of [
      ['--btn-primary-fg', '--btn-primary-bg'],
      ['--btn-primary-fg', '--btn-primary-hover'],
      ['--btn-danger-fg', '--btn-danger-bg'],
      ['--selected-fg', '--selected-bg'],
      ['--color-gold-contrast', '--color-gold'],
    ])
      expect(ratio(colour(ink), colour(fill)), `${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
  });
  it('control edges and the focus ring reach 3:1 on every ground', () => {
    for (const edge of ['--field-edge', '--btn-outline-edge', '--color-focus-ring'])
      for (const ground of GROUNDS)
        expect(ratio(colour(edge), colour(ground)), `${edge} on ${ground}`).toBeGreaterThanOrEqual(
          3,
        );
  });
});

describe('the field is a full surface', () => {
  const surfaces = ['colors', 'field'].flatMap((f) => rules(readText(`src/ui/tokens/${f}.css`)));
  const namesOf = (selector) =>
    customProps(surfaces.find((r) => r.selector === selector).body).map(([name]) => name);

  it('re-points every semantic colour the stage does, so no part keeps a paper colour on green', () => {
    expect(namesOf("[data-surface='field']")).toEqual(
      expect.arrayContaining(namesOf("[data-surface='stage']")),
    );
  });
  it('is deeper on a night page', () => {
    const [day, night] = ['field', 'field-night'].map((c) =>
      luminance(resolve('var(--color-canvas)', contextMap(files, c))),
    );
    expect(night).toBeLessThan(day);
  });
});
