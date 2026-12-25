import { el } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal } from './gate.js';
import { ask, mayTakeFocus } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { plural } from './format.js';
import './resultsOnlyPanel.css';

// The owner's queue for results sent through the open page (/results-submit/). Everything a sender typed is shown as plain text
// (el() sets textContent, never HTML). Approve stays disabled until the owner records HOW they confirmed the sender, and
// the exact created_at text goes back with the decision so a row edited after it was opened is refused (submission_changed).
// A decision goes through the results-submit Edge Function, which emails the sender. This is the one place an admin sees a
// sender's email address (owner-approved D-A4 exception, 24 Dec 2026).
const text = (tag, value) => el(tag, { text: value });
const METHODS = [
  ['confirmed_with_contact', 'I confirmed with the organiser by a contact I already had'],
  ['found_on_group_page', "I found the result on the organiser's own page or post"],
  ['known_to_me', 'I know this event and its organiser myself'],
];
function button(label, action, primary = false) {
  const node = el('button', {
    text: label,
    className: 'btn tap-target ' + (primary ? 'btn-primary' : 'btn-outline'),
    attrs: { type: 'button' },
  });
  node.onclick = action;
  return node;
}
const when = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? String(value)
    : d.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      }) + ' UTC';
};
function usable(row) {
  return (
    typeof row?.id === 'string' &&
    typeof row.created_at_exact === 'string' &&
    typeof row.event_name === 'string' &&
    typeof row.organiser_name === 'string' &&
    typeof row.sender_name === 'string' &&
    typeof row.sender_email === 'string' &&
    Array.isArray(row.placings) &&
    row.placings.every((p) => Number.isInteger(p?.place) && typeof p.name === 'string')
  );
}

export function mountResultsPublicPanel(host, ctx) {
  const feedback = feedbackRegion();
  const content = el('div', { className: 'review-stack' });
  const panel = el('section', { className: 'review-stack adm-results-review' }, [
    el('h1', { text: 'Sent-in results', attrs: { tabindex: '-1', 'data-heading': 'true' } }),
    feedback,
    content,
  ]);
  host.append(panel);
  let gone = false;
  const say = (message, tone) =>
    setFeedback(feedback, message, tone, { focus: mayTakeFocus(host) });

  async function load(message = '', reopen = null, tone) {
    content.replaceChildren();
    say('Loading sent-in results…');
    const { data, error } = await ask(ctx, 'admin_list_results_public', { p_status: 'pending' });
    if (gone || isGateRefusal(error)) return;
    if (error || !Array.isArray(data) || !data.every(usable)) {
      say(
        [message, 'Could not load sent-in results. Try again.'].filter(Boolean).join(' '),
        'error',
      );
      content.append(button('Try again', () => load()));
      return;
    }
    const changed = data.find((row) => row.id === reopen);
    if (changed) detail(changed);
    else {
      content.append(button('Refresh', () => load()));
      if (!data.length) content.append(text('p', 'Nothing is waiting for review.'));
      for (const row of data) {
        content.append(
          el('article', { className: 'review-open review-stack' }, [
            text('strong', row.organiser_name),
            text('h2', row.event_name),
            text(
              'p',
              [row.event_date, plural(row.placings.length, 'placing')].filter(Boolean).join(' · '),
            ),
            text('small', 'Sent ' + when(row.created_at)),
            button('Review', () => detail(row)),
          ]),
        );
      }
    }
    say(message, tone);
  }

  function checks(row) {
    const items = [
      'Sender name (as typed): ' + row.sender_name,
      'Sender email (confirmed by code): ' + row.sender_email,
      row.free_email
        ? 'Free email address (' + row.email_domain + '): nothing links it to the organiser.'
        : 'Email domain: ' + row.email_domain + '. Does it match the organiser?',
      row.proof_url ? 'Link they gave: ' + row.proof_url : 'No link given.',
      row.earlier_approved
        ? plural(row.earlier_approved, 'earlier submission') + ' from this sender approved.'
        : 'First time this sender is seen.',
    ];
    if (row.earlier_rejected)
      items.push(
        plural(row.earlier_rejected, 'earlier submission') + ' from this sender rejected.',
      );
    if (row.same_event_elsewhere)
      items.push('Another submission names the same event and date. Check for a duplicate.');
    if (row.same_source_week > 1)
      items.push(
        'Several submissions came from the same source this week (' + row.same_source_week + ').',
      );
    // plain lines, not a list: the panel's list styling is made for numbered placings and squeezes a sentence into a column
    return el(
      'div',
      { className: 'review-stack' },
      items.map((t) => text('p', t)),
    );
  }

  function detail(row) {
    const heading = el('h2', { text: row.event_name, attrs: { tabindex: '-1' } });
    const list = el(
      'ol',
      {},
      row.placings.map((p) =>
        el('li', {}, [
          text('strong', p.place),
          el('div', {}, [
            text('b', p.name),
            text('small', [p.team, p.country].filter(Boolean).join(' · ')),
          ]),
        ]),
      ),
    );
    const select = el(
      'select',
      { className: 'field-input tap-target', attrs: { id: 'rp-method' } },
      [
        el('option', { text: 'Choose how you checked…', attrs: { value: '' } }),
        ...METHODS.map(([value, label]) => el('option', { text: label, attrs: { value } })),
      ],
    );
    const approve = button('Approve and publish', () => decide('approve', null), true);
    approve.disabled = true;
    select.onchange = () => {
      approve.disabled = !select.value;
    };
    const actions = el('div', { className: 'review-stack' });
    const reject = button('Reject', () => {
      const note = el('input', {
        className: 'field-input tap-target',
        attrs: { maxlength: 500, required: '' },
      });
      const confirm = button('Confirm rejection', () => {
        if (note.value.trim()) void decide('reject', note.value.trim());
      });
      confirm.disabled = true;
      note.oninput = () => {
        confirm.disabled = !note.value.trim();
      };
      actions.replaceChildren(
        el('label', {}, [document.createTextNode('Reason (sent to the sender)'), note]),
        confirm,
        button('Cancel', () => {
          actions.replaceChildren(approve, reject);
          reject.focus();
        }),
      );
      note.focus();
    });
    actions.append(approve, reject);
    say('');
    content.replaceChildren(
      button('Back to the list', () => load()),
      el('article', { className: 'review-open review-stack' }, [
        text('strong', 'Organiser-reported'),
        heading,
        text(
          'p',
          [row.competition_name, row.event_date, row.venue, row.city].filter(Boolean).join(' · '),
        ),
        list,
        text('p', 'Organised by ' + row.organiser_name),
      ]),
      el('article', { className: 'review-open review-stack' }, [
        text('h3', 'Is this the organiser?'),
        checks(row),
        el('label', { attrs: { for: 'rp-method' } }, [
          document.createTextNode('How did you check?'),
        ]),
        select,
      ]),
      actions,
    );
    if (mayTakeFocus(host)) heading.focus();

    async function decide(decision, note) {
      content.replaceChildren();
      say('Saving review…');
      const { data, error } = await ctx.callFunction('results-submit', {
        action: decision,
        id: row.id,
        created_at_exact: row.created_at_exact,
        check_method: decision === 'approve' ? select.value : null,
        note,
      });
      if (gone) return;
      if (data?.ok) {
        await load(
          (decision === 'approve' ? 'Published. ' : 'Rejected. ') +
            (data.sent ? 'Email sent to the sender.' : 'The email to the sender failed.'),
          null,
          'success',
        );
        return;
      }
      const message =
        error?.hint && error.hint !== 'server_error'
          ? describeAdminError(error)
          : 'Could not confirm this decision. Check the list before trying again.';
      await load(message, error?.hint === 'submission_changed' ? row.id : null, 'error');
    }
  }
  void load();
  return {
    unmount() {
      gone = true;
      panel.remove();
    },
  };
}
