// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildArches, sweepArches } from './arches.js';

describe('buildArches', () => {
  it('draws the three arches of the mark, inside out, and hides them from assistive tech', () => {
    const svg = buildArches();
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    const radii = [...svg.querySelectorAll('path')].map((p) =>
      Number(/a(\d+)/.exec(p.getAttribute('d'))[1]),
    );
    expect(radii).toEqual([144, 360, 576]);
  });
});

describe('sweepArches', () => {
  it('marks the arches as sweeping until the outermost one finishes', () => {
    const svg = buildArches();
    sweepArches(svg);
    const [inner, , outer] = svg.children;
    inner.dispatchEvent(new Event('animationend'));
    expect(svg.classList.contains('is-sweeping')).toBe(true);
    outer.dispatchEvent(new Event('animationend'));
    expect(svg.classList.contains('is-sweeping')).toBe(false);
  });
});
