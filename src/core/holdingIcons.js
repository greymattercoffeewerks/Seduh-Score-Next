// The five drawings of the audience screens' holding cards (core/viewer-shell.js), one line weight, in the text's own
// colour. Emoji stood here before 6.0.0: every phone draws those differently, and in its own colours. The signal is the
// logo's arches over a dot. Decorative: the card's title says the state.
import { svgEl } from './dom.js';

const ARCHES = [
  ['path', { d: 'M3.5 16a8.5 8.5 0 0 1 17 0' }],
  ['path', { d: 'M7.5 16a4.5 4.5 0 0 1 9 0' }],
];
const DOT = ['circle', { cx: '12', cy: '16.5', r: '1.25', class: 'holding-icon-dot' }];
const SCREEN = ['path', { d: 'M3.5 5h17v11h-17zM9 20h6M12 16v4' }];

const ICONS = {
  connecting: [...ARCHES, DOT],
  noEvent: [['path', { d: 'M4 6.5h16V20H4zM4 11h16M8.5 4v4.5M15.5 4v4.5' }]],
  notStarted: [
    ['circle', { cx: '12', cy: '12', r: '8.5' }],
    ['path', { d: 'M12 7v5l3.5 2' }],
  ],
  pending: [SCREEN],
  lost: [...ARCHES, DOT, ['path', { d: 'M4.5 20.5l15-17' }]],
};

export function holdingIcon(phase) {
  const svg = svgEl('svg', {
    viewBox: '0 0 24 24',
    class: 'holding-icon',
    'data-icon': phase,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  svg.append(...ICONS[phase].map(([tag, attrs]) => svgEl(tag, attrs)));
  return svg;
}
