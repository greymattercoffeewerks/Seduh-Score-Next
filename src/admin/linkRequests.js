// "Link and join requests" on the Seduh ID screen (20270203100000): a person asked for results to be linked, or for
// two Seduh IDs of theirs to become one. Names on open requests only, never a phone. Text only (`el()`).
import { el } from '../core/dom.js';
import { confirmDialog } from '../core/feedback.js';
import { describeAdminError } from './adminErrors.js';
import { SLOW_MESSAGE } from './gate.js';
import { ask } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { button, createWriter, panel } from './seduhIdParts.js';
import { readPerson, label, personName, plural } from './seduhIdData.js';

export function readLinkRequest(row) {
  const requester = readPerson(row?.requester);
  if (!requester || !Number.isInteger(row?.id) || !['results', 'account'].includes(row?.kind)) {
    return null;
  }
  return {
    id: row.id,
    kind: row.kind,
    requester,
    other: row.other ? readPerson(row.other) : null,
  };
}

const describe = (person) =>
  `${label(person)} ${personName(person)} · ${person.organisations.join(', ') || 'no organisation'} · ${plural(person.entries, 'entry', 'entries')}`;

export function mountLinkRequests(ctx, changed) {
  const element = el('div', { className: 'adm-panel-body' });
  const feedback = feedbackRegion();
  const list = el('div', { className: 'adm-panel-body' });
  element.append(feedback, list);
  element.hidden = true;

  const write = createWriter(ctx, (message, tone) =>
    setFeedback(feedback, message, tone, { focus: true }),
  );

  async function decide(node, request, decision, keep, question) {
    if (question && !(await confirmDialog(question))) return;
    await write(
      node,
      'admin_link_request_decide',
      { p_id: request.id, p_decision: decision, p_keep: keep },
      async () => {
        setFeedback(feedback, decision === 'approve' ? 'Joined.' : 'Request rejected.', 'success', {
          focus: true,
        });
        await load();
        await changed?.();
      },
    );
  }

  function card(request) {
    const { requester, other, kind } = request;
    const actions = [];
    const join = (name, keep, text) =>
      button(
        name,
        (node) =>
          decide(node, request, 'approve', keep, {
            title: 'Join these?',
            body: `${text} Only owner SQL can undo this. Only approve if you are sure they are the same person.`,
            confirmLabel: 'Join',
          }),
        { primary: true },
      );
    if (other && kind === 'results') {
      actions.push(
        join('Link these results', null, `${label(other)} moves onto ${label(requester)}.`),
      );
    } else if (other) {
      actions.push(
        join(
          `Keep ${label(requester)}`,
          'requester',
          `${label(other)} is closed and its records move to ${label(requester)}.`,
        ),
        join(
          `Keep ${label(other)}`,
          'other',
          `${label(requester)} is closed and its records move to ${label(other)}.`,
        ),
      );
    }
    actions.push(button('Reject', (node) => decide(node, request, 'reject', null)));
    return el('div', { className: 'adm-link-request', attrs: { 'data-request': request.id } }, [
      el('p', {
        className: 'adm-eyebrow',
        text: kind === 'results' ? 'Link results' : 'Two Seduh IDs, one person',
      }),
      el('p', { text: `Asked by ${describe(requester)}` }),
      el('p', {
        text: other ? `Other: ${describe(other)}` : 'No results found for the number they gave.',
      }),
      el('p', {
        className: 'adm-notice',
        text:
          kind === 'results'
            ? 'A phone number is not proof. Before you link, check with the person or their organiser.'
            : 'They asked while signed in to the first one, so keep that unless you have a reason not to.',
      }),
      el('div', { className: 'adm-actions-row' }, actions),
    ]);
  }

  async function load() {
    const { data, error } = await ask(ctx, 'admin_link_requests', {});
    if (error) {
      element.hidden = false;
      list.replaceChildren();
      setFeedback(feedback, error.timedOut ? SLOW_MESSAGE : describeAdminError(error), 'error', {
        focus: false,
      });
      return;
    }
    const requests = (Array.isArray(data) ? data : []).map(readLinkRequest).filter(Boolean);
    element.hidden = requests.length === 0 && !feedback.textContent;
    list.replaceChildren(
      ...(requests.length === 0
        ? []
        : [
            panel('Link and join requests', `${requests.length} waiting`, requests.map(card), {
              id: 'adm-link-heading',
            }),
          ]),
    );
  }

  return { element, load };
}
