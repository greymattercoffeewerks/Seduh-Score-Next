// "Link my results" and "I have two Seduh IDs" on the My Seduh ID page. The person only asks: an admin decides
// (20270203100000). Text only (`el()`), and every message comes from this file, never from the database.
import { el } from '../core/dom.js';

export const LINK_MESSAGES = Object.freeze({
  phone_invalid: 'Enter the number with its country code, like +673 812 3456.',
  merge_code_invalid: 'That code is not valid or has expired. Make a new one and try again.',
  merge_same_account: 'That code is from this Seduh ID. Make it while signed in to the other one.',
  link_request_waiting: 'You already have a request waiting.',
  link_request_limit: 'You have sent several requests this month. Please try again next month.',
  link_request_closed: 'That request is no longer waiting.',
  timeout: 'That took too long. Refresh the page to see whether it went through.',
  offline: 'No connection. Check it and try again.',
});
const messageFor = (hint) => LINK_MESSAGES[hint] ?? 'Something went wrong. Please try again.';

const STATUS_TEXT = {
  pending: 'Waiting for us to check',
  approved: 'Done',
  rejected: 'Not matched',
  withdrawn: 'Cancelled',
};
const what = (r) =>
  r.kind === 'account'
    ? `Join with ${r.other_handle ? `@${r.other_handle}` : 'your other Seduh ID'}`
    : 'Link results by phone number';

// A message shows beside the control that was pressed: on a phone the top of the section is off screen.
function liveLine() {
  const node = el('p', { className: 'me-live', attrs: { role: 'status' } });
  const say = (text, tone) => {
    node.textContent = text ?? '';
    if (tone) node.dataset.tone = tone;
    else delete node.dataset.tone;
  };
  return { node, say };
}

export function meLinkSection({ api }) {
  const atList = liveLine();
  const atCode = liveLine();
  const lines = [atList, atCode];
  const list = el('ul', { className: 'me-entry-list', attrs: { role: 'list' } });
  const codeOut = el('p', { className: 'claim-hint', attrs: { 'data-code': '' } });
  let busy = false;

  async function run(work) {
    if (busy) return;
    busy = true;
    for (const line of lines) line.say('');
    try {
      await work();
    } finally {
      busy = false;
    }
  }

  async function reload() {
    const result = await api.loadLinkRequests();
    if (!result.ok) return atList.say(messageFor(result.hint), 'error');
    list.replaceChildren(
      ...(Array.isArray(result.data) ? result.data : []).map((r) => {
        const row = el('li', {}, [
          el('span', { text: `${what(r)}: ${STATUS_TEXT[r.status] ?? 'Waiting'}` }),
        ]);
        if (r.status === 'pending') {
          const cancel = action('Cancel request', () =>
            run(async () => {
              const done = await api.withdrawLinkRequest(r.id);
              if (!done.ok) atList.say(messageFor(done.hint), 'error');
              else atList.say('Request cancelled.', 'success');
              await reload();
            }),
          );
          row.appendChild(cancel);
        }
        return row;
      }),
    );
  }

  function action(text, onClick, type = 'button') {
    const b = el('button', {
      className: 'action action-outline claim-button',
      text,
      attrs: { type },
    });
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  function askForm({ id, label, hint, attrs, submit, send, done }) {
    const input = el('input', { className: 'claim-input', attrs: { id, ...attrs } });
    const form = el('form', { className: 'claim-form', attrs: { novalidate: '' } }, [
      el('div', { className: 'claim-field' }, [
        el('label', { text: label, attrs: { for: id } }),
        input,
        el('p', { className: 'claim-hint', text: hint }),
      ]),
      action(submit, null, 'submit'),
    ]);
    const line = liveLine();
    lines.push(line);
    form.appendChild(line.node);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      run(async () => {
        const result = await send(input.value.trim());
        if (!result.ok) return line.say(messageFor(result.hint), 'error');
        input.value = '';
        line.say(done, 'success');
        await reload();
      });
    });
    return form;
  }

  const makeCode = action('Make a code', () =>
    run(async () => {
      const result = await api.mergeCode();
      if (!result.ok || typeof result.data !== 'string') {
        return atCode.say(messageFor(result.hint), 'error');
      }
      codeOut.textContent = `Your code: ${result.data}. It works for 30 minutes. Sign out, sign in to the Seduh ID you want to keep using, and enter it there.`;
    }),
  );

  const section = el(
    'section',
    { className: 'me-section', attrs: { 'aria-labelledby': 'me-link-title' } },
    [
      el('h2', { id: 'me-link-title', className: 'claim-h2', text: 'Missing results?' }),
      el('p', {
        className: 'claim-hint',
        text: 'Ask us to add results from Seduh events, or to join a second Seduh ID of yours. We check each request before anything changes.',
      }),
      list,
      atList.node,
      el('h3', { className: 'me-h3', text: 'Link my results' }),
      askForm({
        id: 'me-link-phone',
        label: 'Phone number you gave at the event',
        hint: 'With the country code, like +673 812 3456. We use it once to look, and do not keep it.',
        attrs: { type: 'tel', autocomplete: 'tel', maxlength: '24' },
        submit: 'Ask to link',
        send: (value) => api.askLinkResults(value),
        done: 'Request sent. We will check it.',
      }),
      el('h3', { className: 'me-h3', text: 'I have two Seduh IDs' }),
      el('p', {
        className: 'claim-hint',
        text: 'First make a code while signed in to one of them. Then enter it while signed in to the one you would rather keep. Anything you hide on either stays hidden.',
      }),
      el('div', { className: 'claim-form' }, [makeCode, atCode.node, codeOut]),
      askForm({
        id: 'me-link-code',
        label: 'Code from your other Seduh ID',
        hint: 'The other handle and number stop working once we join them.',
        attrs: { type: 'text', autocomplete: 'off', autocapitalize: 'characters', maxlength: '24' },
        submit: 'Ask to join',
        send: (value) => api.askMerge(value),
        done: 'Request sent. We will check it.',
      }),
    ],
  );
  reload();
  return section;
}
