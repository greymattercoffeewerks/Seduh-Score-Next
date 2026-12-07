import { describe, it, expect } from 'vitest';
import { el } from '../core/dom.js';
import { pageHead, TENANTS_EYEBROW } from './pageHead.js';

describe('pageHead', () => {
  it('puts the eyebrow above the title and keeps the title as the h1', () => {
    const h1 = el('h1', { text: 'Organisations' });
    const head = pageHead(TENANTS_EYEBROW, h1);
    expect(head.querySelector('.adm-eyebrow').textContent).toBe('Tenants · invite only');
    expect(head.querySelector('h1')).toBe(h1);
    expect(head.querySelector('.adm-head-actions')).toBeNull();
  });
  it('draws the actions on the right when there are some', () => {
    const a = el('a', { text: 'Change plan', attrs: { href: '#/plan/x' } });
    const head = pageHead('x', el('h1', { text: 't' }), [a]);
    expect(head.querySelector('.adm-head-actions a')).toBe(a);
  });
});
