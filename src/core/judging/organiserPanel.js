import { el } from '../dom.js';
import { passWord, deviceWord, judgeWord } from './words.js';
import './organiserPanel.css';

function action(text, name, callback) {
  const button = el('button', {
    className: 'btn btn-outline tap-target',
    text,
    attrs: { type: 'button', 'aria-label': text + ' for ' + name },
  });
  button.onclick = callback;
  return button;
}

export function organiserPanel({ isTest, rows, allIn }, { onApprove, onRevoke } = {}) {
  const root = el('section', { className: 'judging-panel' });
  if (isTest) root.append(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
  const done = rows.filter((row) => row.submitted === true).length;
  root.append(
    el('p', { className: 'panel-kicker', text: 'Organiser' }),
    el('h2', { text: 'Judging panel' }),
    el('p', {
      attrs: { role: 'status' },
      text: allIn ? 'All judges submitted' : 'Judges in · ' + done + ' of ' + rows.length,
    }),
  );
  const list = el('ul');
  for (const { seat, name, roleLabel, passState, deviceState, submitted } of rows) {
    const row = el('li', { className: 'card' }, [
      el('p', { className: 'panel-seat', text: 'Seat ' + seat + ' · ' + roleLabel }),
      el('h3', { text: name }),
      el('p', { text: passWord(passState) + ' · ' + deviceWord(deviceState) }),
      el('strong', { text: submitted === true ? judgeWord('submitted') : 'Not submitted' }),
    ]);
    if (passState === 'issued' || passState === 'claimed') {
      const buttons = el('div', { className: 'panel-actions' });
      if (deviceState === 'pending') {
        row.append(
          el('p', {
            className: 'form-field-hint',
            text: 'Approve only when this person shows you their device.',
          }),
        );
        buttons.append(action('Approve device', name, () => onApprove?.(seat)));
      }
      buttons.append(action('Revoke pass', name, () => onRevoke?.(seat)));
      row.append(buttons);
    }
    list.append(row);
  }
  root.append(list);
  return root;
}
