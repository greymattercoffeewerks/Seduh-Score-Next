import { el } from '../core/dom.js';
import { applySurface, saveSurface, safeSession } from './theme.js';

// "Dark" with aria-pressed: the name is its visible word and the state is the state.
export function themeButton({ root = document.documentElement, storage } = {}) {
  const store = storage ?? safeSession();
  const button = el('button', {
    className: 'btn btn-outline tap-target adm-theme',
    text: 'Dark',
    attrs: {
      type: 'button',
      'aria-pressed': String(root.getAttribute('data-surface') === 'stage'),
    },
  });
  button.addEventListener('click', () => {
    const next = root.getAttribute('data-surface') === 'stage' ? 'paper' : 'stage';
    applySurface(root, next);
    saveSurface(store, next);
    button.setAttribute('aria-pressed', String(next === 'stage'));
  });
  return button;
}
