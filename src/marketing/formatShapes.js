// Each format's own small drawing, by the icon name tourFormats.js gives it: three cups with one odd, a bracket, a grid
// of tokens, a league table. The landing page and the Formats page share them, so a format looks the same everywhere.
// Decorative: hidden from assistive tech, the name beside it carries the meaning.
import { svgEl } from '../core/dom.js';

// Filled tokens per column, of three.
const TOKENS = [2, 3, 1, 2];
const tokenDots = (filled) =>
  TOKENS.flatMap((count, col) =>
    [0, 1, 2]
      .filter((row) => 2 - row < count === filled)
      .map((row) => [6.5 + col * 13, 11 + row * 15, 4.5]),
  );

const SHAPES = {
  cup: {
    open: [
      [26, 13, 9],
      [13, 37, 9],
    ],
    solid: [[39, 37, 9]],
  },
  bracket: { lines: 'M4 10h16v32H4M20 26h14', solid: [[41, 26, 6]] },
  team: { open: tokenDots(false), solid: tokenDots(true) },
  league: { lines: 'M6 10h40M6 26h28M6 42h18' },
};

/** The drawing for an icon name; an unknown name gets the cups, never an error. */
export function formatShape(name) {
  const { lines, open = [], solid = [] } = SHAPES[name] ?? SHAPES.cup;
  const svg = svgEl('svg', {
    class: 'format-shape',
    viewBox: '0 0 52 52',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const circle = ([cx, cy, r], className) => svgEl('circle', { cx, cy, r, class: className });
  if (lines) svg.append(svgEl('path', { d: lines }));
  svg.append(
    ...open.map((at) => circle(at, 'format-shape-open')),
    ...solid.map((at) => circle(at, 'format-shape-solid')),
  );
  return svg;
}
