import { el } from '../dom.js';
import './judgingControls.css';

export function button(text, action) {
  const node = el('button', {
    text,
    className: 'btn btn-outline tap-target',
    attrs: { type: 'button' },
  });
  node.onclick = action;
  return node;
}
export function control(label, attrs, choices) {
  const input = el(choices ? 'select' : 'input', { className: 'field-input tap-target', attrs });
  for (const { key, label } of choices ?? [])
    input.append(el('option', { text: label, attrs: { value: key } }));
  return el('label', { className: 'form-field' }, [
    el('span', { text: label, className: 'form-field-label' }),
    input,
  ]);
}
