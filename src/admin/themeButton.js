import { el, svgEl } from '../core/dom.js';
import { applySurface, saveSurface, safeSession } from './theme.js';

// "Dark" with aria-pressed: the name is its visible word and the state is the state.
export function themeButton({ root = document.documentElement, storage } = {}) {
  const store = storage ?? safeSession();
  const button = el('button', {
    className: 'btn btn-outline tap-target adm-theme',
    attrs: {
      type: 'button',
      'aria-label': 'Dark mode',
      title: 'Dark mode',
      'aria-pressed': String(root.getAttribute('data-surface') === 'stage'),
    },
  });
  const icon = svgEl('svg', {
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.5',
    class: 'adm-theme-icon',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  icon.append(
    svgEl('circle', { cx: '8', cy: '8', r: '3.5' }),
    svgEl('path', {
      d: 'M8 1v2M8 13v2M1 8h2M13 8h2M3 3l1.4 1.4M11.6 11.6 13 13M3 13l1.4-1.4M11.6 4.4 13 3',
    }),
  );
  button.append(icon);
  button.addEventListener('click', () => {
    const next = root.getAttribute('data-surface') === 'stage' ? 'paper' : 'stage';
    applySurface(root, next);
    saveSurface(store, next);
    button.setAttribute('aria-pressed', String(next === 'stage'));
  });
  return button;
}
