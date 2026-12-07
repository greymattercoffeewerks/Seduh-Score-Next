// The page head every restyled screen shares (Admin World, spec 7): a small mono eyebrow above the title and,
// optionally, the screen's main actions on the right. The title stays the screen's h1 (the caller keeps focus on it).
import { el } from '../core/dom.js';

export function pageHead(eyebrowText, title, actions = []) {
  return el('div', { className: 'adm-head' }, [
    el('div', { className: 'adm-head-title' }, [
      el('p', { className: 'adm-eyebrow', text: eyebrowText }),
      title,
    ]),
    ...(actions.length > 0 ? [el('div', { className: 'adm-head-actions' }, actions)] : []),
  ]);
}

export const TENANTS_EYEBROW = 'Tenants · invite only';
