import { confirmInPlace } from '../feedback.js';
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

export function organiserPanel(
  { isTest, rows, allIn, pinRequired, progress, showBanner = isTest },
  { onApprove, onRevoke, onReprint } = {},
) {
  const root = el('section', { className: 'judging-panel' });
  if (showBanner) root.append(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
  const done = rows.filter((row) => row.submitted === true).length;
  root.append(
    el('p', { className: 'panel-kicker', text: 'Organiser' }),
    el('h2', { text: 'Judging panel' }),
    el('p', {
      attrs: { role: 'status' },
      text: !rows.length
        ? 'No judges have been issued a pass yet'
        : allIn
          ? 'All judges submitted'
          : 'Submitted ' + (progress?.done ?? done) + ' of ' + (progress?.total ?? rows.length),
    }),
  );
  const list = el('ul');
  for (const { seat, name, roleLabel, passState, deviceState, deviceLabel, submitted } of rows) {
    const row = el('li', { className: 'card' }, [
      el('p', { className: 'panel-seat', text: 'Seat ' + seat + ' · ' + roleLabel }),
      el('h3', { text: name }),
      el('p', { text: passWord(passState) + ' · ' + deviceWord(deviceState) }),
      el('strong', { text: submitted === true ? judgeWord('submitted') : 'Not submitted' }),
    ]);
    if (passState === 'issued' || passState === 'claimed') {
      const buttons = el('div', { className: 'panel-actions' });
      if (passState === 'claimed' && deviceState === 'pending') {
        if (deviceLabel) row.append(el('strong', { text: deviceLabel }));
        row.append(
          el('p', {
            className: 'form-field-hint',
            text: 'Approve only when this person shows you their device.',
          }),
        );
        if (pinRequired) {
          const pin = el('input', { attrs: { type: 'checkbox' } });
          row.append(
            el('label', { className: 'judge-pin' }, [
              pin,
              el('span', { text: 'I checked the judge’s PIN' }),
            ]),
          );
          const approve = action('Approve device', name, () => onApprove?.(seat, pin.checked));
          approve.disabled = true;
          pin.onchange = () => {
            approve.disabled = !pin.checked;
          };
          buttons.append(approve);
        } else buttons.append(action('Approve device', name, () => onApprove?.(seat)));
      }
      if (onReprint)
        buttons.append(
          action('Reprint pass', name, async (event) => {
            const confirmed = await confirmInPlace(event.currentTarget, {
              title: 'Reprint the pass for ' + name + '?',
              body: 'The old QR stops working at once and this judge’s phone must be approved again. Their submitted sheets are kept.',
              confirmLabel: 'Reprint pass',
              isTest,
            });
            if (confirmed) onReprint(seat);
          }),
        );
      buttons.append(
        action('Revoke pass', name, async (event) => {
          const confirmed = await confirmInPlace(event.currentTarget, {
            title: 'Revoke the pass for ' + name + '?',
            body: 'This judge loses access and their sheets stop counting in unconfirmed rounds. Issue a new pass to restore access.',
            confirmLabel: 'Revoke pass',
            tone: 'danger',
            isTest,
          });
          if (confirmed) onRevoke?.(seat);
        }),
      );
      row.append(buttons);
    }
    list.append(row);
  }
  root.append(list);
  return root;
}
