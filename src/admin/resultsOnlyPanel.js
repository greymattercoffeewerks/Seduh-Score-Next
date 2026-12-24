import { el } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal } from './gate.js';
import { ask, mayTakeFocus } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { plural } from './format.js';
import './resultsOnlyPanel.css';

const text = (tag, value) => el(tag, { text: value });
function button(label, action, primary = false) {
  const node = el('button', {
    text: label,
    className: 'btn tap-target ' + (primary ? 'btn-primary' : 'btn-outline'),
    attrs: { type: 'button' },
  });
  node.onclick = action;
  return node;
}

// The database returns the exact timestamp (microseconds) that the stale check needs; the card shows a plain one.
function friendlyTime(value) {
  const date = new Date(
    String(value)
      .replace(' ', 'T')
      .replace(/([+-]\d\d)$/, '$1:00'),
  );
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      }) + ' UTC';
}

function pending(row) {
  return (
    row?.status === 'submitted' &&
    typeof row.submission_id === 'string' &&
    typeof row.submitted_at === 'string' &&
    row.submitted_at.length > 0 &&
    typeof row.org_name === 'string' &&
    typeof row.event_name === 'string' &&
    Array.isArray(row.placings) &&
    row.placings.length > 0 &&
    row.placings.every((p) => Number.isInteger(p?.place) && typeof p.name === 'string')
  );
}

export function mountResultsOnlyPanel(host, ctx) {
  const feedback = feedbackRegion();
  const content = el('div', { className: 'review-stack' });
  const panel = el('section', { className: 'review-stack adm-results-review' }, [
    el('h1', { text: 'Results review', attrs: { tabindex: '-1', 'data-heading': 'true' } }),
    feedback,
    content,
  ]);
  host.append(panel);
  let gone = false;
  function say(message, tone) {
    setFeedback(feedback, message, tone, { focus: mayTakeFocus(host) });
  }
  async function load(message = '', reopen = null, tone) {
    content.replaceChildren();
    say('Loading pending results…');
    const { data, error } = await ask(ctx, 'admin_list_results_only', { p_status: 'submitted' });
    if (gone || isGateRefusal(error)) return;
    if (error || !Array.isArray(data) || !data.every(pending)) {
      say(
        [message, 'Could not load pending results. Try again.'].filter(Boolean).join(' '),
        'error',
      );
      content.append(button('Try again', () => load()));
      return;
    }
    const changed = data.find((row) => row.submission_id === reopen);
    if (changed) detail(changed);
    else {
      content.append(button('Refresh', () => load()));
      if (!data.length) content.append(text('p', 'No results are waiting for review.'));
      for (const row of data) {
        content.append(
          el('article', { className: 'card review-stack' }, [
            text('strong', row.org_name),
            text('h2', row.event_name),
            text(
              'p',
              [row.event_date, plural(row.placings.length, 'placing')].filter(Boolean).join(' · '),
            ),
            text('small', 'Submitted ' + friendlyTime(row.submitted_at)),
            button('Review results', () => detail(row)),
          ]),
        );
      }
    }
    say(message, tone);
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
    const actions = el('div', { className: 'review-stack' });
    const approve = button('Approve', () => decide('approve', null), true);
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
        el('label', {}, [document.createTextNode('Note for the organiser'), note]),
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
      button('Back to pending results', () => load()),
      el('article', { className: 'card review-stack' }, [
        text('strong', 'Organiser-reported'),
        heading,
        text(
          'p',
          [row.competition_name, row.event_date, row.venue, row.city].filter(Boolean).join(' · '),
        ),
        list,
        text('p', 'Reported by ' + row.org_name),
      ]),
      actions,
    );
    if (mayTakeFocus(host)) heading.focus();
    async function decide(decision, note) {
      content.replaceChildren();
      say('Saving review…');
      const { error } = await ask(ctx, 'admin_review_results_only', {
        p_submission_id: row.submission_id,
        p_decision: decision,
        p_note: note,
        // The original database text is the version token, including all six fractional digits.
        p_expected_submitted_at: row.submitted_at,
      });
      if (gone || isGateRefusal(error)) return;
      if (error) {
        const message = error.hint
          ? describeAdminError(error)
          : 'Could not confirm this decision. Check the pending results.';
        await load(
          message,
          error.hint === 'submission_changed' ? row.submission_id : null,
          'error',
        );
      } else
        await load(
          decision === 'approve' ? 'Results approved.' : 'Results rejected.',
          null,
          'success',
        );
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
