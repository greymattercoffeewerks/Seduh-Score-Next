// The open items on the Seduh ID screen (Admin World W7; D-A4 as amended 2026-12-16, Q1 = b): the headline figures, the
// merge candidate with how the person connects, the register of people with open items, disputed results and privacy
// requests. Every change goes to one audited admin function, then everything is read again from the database: the
// screen never draws what it believes it did.
import { el } from '../core/dom.js';
import { confirmDialog } from '../core/feedback.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatDateTime } from './format.js';
import { ask } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { button, connections, createWriter, field, mark, panel, select } from './seduhIdParts.js';
import {
  KINDS,
  REASONS,
  daysLeft,
  formatName,
  label,
  personName,
  plural,
  readCandidate,
  readDispute,
  readQueueCounts,
  readRegisterRow,
  readRequest,
  readRows,
  seduhNumber,
  shortNumber,
} from './seduhIdData.js';

export const ITEMS_READ_FAILED = 'The open items could not be read. Try again.';

const READS = [
  ['admin_identity_queue_counts', readQueueCounts],
  ['admin_identity_candidates', (data) => readRows(data, readCandidate)],
  ['admin_identity_register', (data) => readRows(data, readRegisterRow)],
  ['admin_dispute_list', (data) => readRows(data, readDispute)],
  ['admin_privacy_request_list', (data) => readRows(data, readRequest)],
];

function figure(name, value, line, tone) {
  return el('div', { className: 'adm-kpi' }, [
    el('dt', { className: 'adm-eyebrow', text: name }),
    el('dd', {
      className: 'adm-kpi-value',
      text: String(value),
      attrs: tone ? { 'data-tone': tone } : {},
    }),
    el('dd', { className: 'adm-muted', text: line }),
  ]);
}

function figures(queue, counts) {
  const active = counts?.identities_active;
  const share = active ? Math.round((queue.multi_org / active) * 100) : 0;
  const oldest =
    queue.oldestDaysLeft === null ? 'none open' : `oldest: ${daysLeft(queue.oldestDaysLeft)}`;
  return el('dl', { className: 'adm-kpis' }, [
    figure(
      'Identities',
      active ?? '—',
      counts
        ? `${plural(counts.people_linked, 'roster entry', 'roster entries')} linked`
        : 'Not read',
    ),
    figure('In 2+ organisations', queue.multi_org, counts ? `${share}% of all identities` : ''),
    figure(
      'Merge candidates',
      queue.candidates,
      `${queue.candidates_strong} scored 90 or more`,
      queue.candidates > 0 ? 'warn' : '',
    ),
    figure(
      'Privacy requests open',
      queue.requests_open,
      queue.disputes_pending > 0
        ? `${oldest} · ${plural(queue.disputes_pending, 'dispute')} waiting`
        : oldest,
      queue.requests_open > 0 ? 'gold' : '',
    ),
  ]);
}

const matchMark = (name, match) =>
  match === null
    ? mark(`${name} not held`)
    : mark(`${name} ${match ? 'matches' : 'differs'}`, match ? 'ok' : 'mute');

const personHref = (id) => `#/seduh-id/person/${id}`;

function side(person) {
  return el('div', { className: 'adm-side' }, [
    el('a', {
      className: 'adm-link-inline adm-sid',
      text: label(person),
      attrs: { href: personHref(person.id) },
    }),
    el('strong', { text: personName(person) }),
    el('span', {
      className: 'adm-muted',
      text: person.organisations.join(' · ') || 'No organisation',
    }),
    el('span', {
      className: 'adm-muted',
      text: `Since ${person.since ?? 'unknown'} · ${plural(person.entries, 'entry', 'entries')}`,
    }),
  ]);
}

export function profileMark(person) {
  if (person.requestDaysLeft !== null) return mark(`Request, ${person.requestDaysLeft} d`, 'warn');
  if (person.profile === 'opted_out') return mark('Opted out');
  if (person.profile === 'public') return mark('Public', 'ok');
  if (person.profile === 'hidden') return mark('Hidden');
  return mark('Unclaimed');
}

export function mountOpenItems(ctx, reload) {
  let disposed = false;
  let skipped = 0;
  let data = null;
  let counts = null;
  const feedback = feedbackRegion();
  const content = el('div', { className: 'adm-panel-body' });
  const element = el('div', { className: 'adm-panel-body' }, [feedback, content]);
  const say = (message, tone) => setFeedback(feedback, message, tone);
  const write = createWriter(ctx, say);
  const focusHeading = (id) => (element.querySelector(`#${id}`) ?? feedback).focus();

  async function change(node, name, args, done, headingId) {
    await write(node, name, args, async () => {
      if (disposed) return;
      if ((await reload()) !== 'ok') {
        if (!disposed)
          setFeedback(feedback, `${done} The screen could not be read again.`, 'success');
        return;
      }
      setFeedback(feedback, done, 'success', { focus: false });
      // the control that had focus is gone: keep keyboard focus at the section it was in
      focusHeading(headingId);
    });
  }

  function candidatePanels() {
    const list = data.candidates;
    if (list.length === 0) {
      return panel('Merge candidates', '', [el('p', { text: 'No likely duplicates.' })], {
        id: 'adm-merge-heading',
      });
    }
    const at = skipped % list.length;
    const c = list[at];
    const reason = select(REASONS, 'Choose a reason');
    const keptLabel = shortNumber(c.kept);
    const merge = async (node) => {
      if (!reason.value) return say('Choose why they are the same person first.', 'error');
      const sure = await confirmDialog({
        title: `Merge into ${keptLabel}?`,
        body: `${personName(c.merged)} (${label(c.merged)}) becomes part of ${personName(c.kept)} (${label(c.kept)}). Only owner SQL can undo this.`,
        confirmLabel: 'Merge',
      });
      if (!sure || disposed) return;
      await change(
        node,
        'admin_identity_merge',
        { p_kept: c.kept.id, p_merged: c.merged.id, p_reason: reason.value },
        'Merged.',
        'adm-merge-heading',
      );
    };
    const different = (node) =>
      change(
        node,
        'admin_identity_not_duplicate',
        { p_a: c.kept.id, p_b: c.merged.id },
        'Marked as different people.',
        'adm-merge-heading',
      );
    const actions = [button('Different people', different)];
    if (list.length > 1) {
      actions.push(
        button('Skip', () => {
          skipped += 1;
          draw();
          focusHeading('adm-merge-heading');
        }),
      );
    }
    const name =
      c.nameMatch === 'different'
        ? mark('Different name')
        : mark(c.nameMatch === 'same' ? 'Same name' : 'Similar name', 'ok');
    const body = [
      el('div', { className: 'adm-merge' }, [
        side(c.kept),
        el('div', { className: 'adm-score' }, [
          el('span', { className: 'adm-kpi-value', text: String(c.score) }),
          el('span', { className: 'adm-eyebrow', text: 'match score' }),
        ]),
        side(c.merged),
      ]),
      el('p', { className: 'adm-pills' }, [
        name,
        matchMark('Cafe', c.cafeMatch),
        matchMark('Country', c.countryMatch),
      ]),
    ];
    if (c.bothClaimed) {
      body.push(
        el('p', {
          className: 'adm-notice',
          text: 'Both are claimed accounts. Merging accounts is owner SQL (runbook).',
        }),
      );
    } else {
      body.push(
        el('p', {
          className: 'adm-notice',
          text: `Merging keeps ${keptLabel}, moves ${plural(c.merged.entries, 'entry', 'entries')} to it, and records identity.merge. Only owner SQL can undo it.`,
        }),
        field('Reason for merging', reason, 'adm-merge-reason'),
      );
      actions.unshift(button(`Merge into ${keptLabel}`, merge, { primary: true }));
    }
    body.push(el('div', { className: 'adm-actions-row' }, actions));
    return el('div', { className: 'adm-pair' }, [
      panel(`Merge candidate ${at + 1} of ${list.length}`, '', body, { id: 'adm-merge-heading' }),
      panel(
        `How ${shortNumber(c.kept)} connects`,
        'Organisations, not scores',
        [
          connections(c.kept.number === null ? 'ID' : seduhNumber(c.kept.number), [
            ...c.kept.organisations.map((org) => ({ name: org })),
            ...c.merged.organisations
              .filter((org) => !c.kept.organisations.includes(org))
              .map((org) => ({ name: org, pending: true })),
          ]),
        ],
        { id: 'adm-connects-heading' },
      ),
    ]);
  }

  function registerPanel() {
    const rows = data.register;
    const headings = ['Seduh ID', 'Name', 'Organisations', 'Entries', 'Profile', 'Since'];
    const row = (person) =>
      el('tr', {}, [
        el('th', { attrs: { scope: 'row' } }, [
          el('a', {
            className: 'adm-link-inline adm-sid adm-row-link',
            text: label(person),
            attrs: { href: personHref(person.id) },
          }),
        ]),
        el('td', { text: personName(person) }),
        el('td', { text: person.organisations.join(' · ') }),
        el('td', { text: String(person.entries) }),
        el('td', {}, [profileMark(person)]),
        el('td', { text: person.since ?? '' }),
      ]);
    const body =
      rows.length === 0
        ? el('p', { text: 'Nobody has an open item.' })
        : el(
            'div',
            {
              className: 'adm-table-wrap',
              attrs: { tabindex: '0', role: 'region', 'aria-label': 'Register table' },
            },
            [
              el('table', { className: 'adm-table adm-register' }, [
                el('thead', {}, [
                  el(
                    'tr',
                    {},
                    headings.map((text) => el('th', { text, attrs: { scope: 'col' } })),
                  ),
                ]),
                el('tbody', {}, rows.map(row)),
              ]),
            ],
          );
    return panel('Register', 'People with an open item', [body], { id: 'adm-register-heading' });
  }

  function disputeRow(d) {
    const about = `${seduhNumber(d.number)} ${d.name ?? ''}`.trim();
    const note = el('input', { attrs: { type: 'text', maxlength: '200' } });
    const decide = (outcome, done) => async (node) => {
      if (!note.value.trim())
        return say('Write a short note about what you checked first.', 'error');
      const wrong = outcome === 'link_wrong';
      const sure = await confirmDialog({
        title: wrong ? 'The link is wrong?' : 'The result stands?',
        body: wrong
          ? 'The roster entry is unlinked from this Seduh ID and the result stays off their profile for good.'
          : 'The result is recorded as theirs. It stays hidden until they choose to show it again.',
        confirmLabel: wrong ? 'Unlink' : 'Confirm',
      });
      if (!sure || disposed) return;
      await change(
        node,
        'admin_dispute_decide',
        { p_id: d.id, p_outcome: outcome, p_note: note.value.trim() },
        done,
        'adm-disputes-heading',
      );
    };
    const when = d.openedAt ? `disputed ${formatDateTime(d.openedAt)}` : 'disputed';
    return el('li', { className: 'adm-item' }, [
      el('a', {
        className: 'adm-link-inline',
        text: about,
        attrs: { href: personHref(d.identityId) },
      }),
      el('span', {
        className: 'adm-muted',
        text: `${formatName(d.format)} · ${d.eventDate ?? 'no date'} · ${d.orgName} · ${when}`,
      }),
      ...(d.reason ? [el('span', { text: `Their reason: ${d.reason}` })] : []),
      ...(d.stillMatches
        ? []
        : [el('span', { className: 'adm-muted', text: 'The roster link was already corrected.' })]),
      field('Note (what you checked)', note, `adm-dispute-note-${d.id}`),
      el('div', { className: 'adm-actions-row' }, [
        button('The result stands', decide('stands', 'Recorded: the result stands.'), {
          name: `The result stands, ${about}`,
        }),
        button('The link is wrong', decide('link_wrong', 'Unlinked and recorded.'), {
          name: `The link is wrong, ${about}`,
        }),
      ]),
    ]);
  }

  function requestRow(r) {
    const about = `${seduhNumber(r.number)} ${r.name ?? ''}`.trim();
    const kind = KINDS.find(([value]) => value === r.kind)?.[1] ?? r.kind;
    const reason = el('input', { attrs: { type: 'text', maxlength: '200' } });
    const step = (node, name, done, note = null) =>
      change(
        node,
        'admin_privacy_request_step',
        { p_id: r.id, p_step: name, p_note: note },
        done,
        'adm-requests-heading',
      );
    const complete = async (node) => {
      const erasing = r.kind === 'erasure' || r.kind === 'objection';
      const sure = await confirmDialog({
        title: `Complete this ${kind.toLowerCase()} request?`,
        body: erasing
          ? 'Their name is removed from the Seduh ID directory and they are opted out. The phone number is kept only so they are not added again. This cannot be undone from here.'
          : 'Only do this once you have answered them by email.',
        confirmLabel: 'Complete',
      });
      if (sure && !disposed) await step(node, 'complete', 'Request completed.');
    };
    const close = (node) =>
      reason.value.trim()
        ? step(node, 'close', 'Request closed.', reason.value.trim())
        : say('Write why it is closed without action first.', 'error');
    const actions = [
      ...(r.acknowledged
        ? []
        : [
            button(
              'Mark acknowledged',
              (node) => step(node, 'acknowledge', 'Marked acknowledged.'),
              {
                name: `Mark acknowledged, ${about}`,
              },
            ),
          ]),
      button('Complete', complete, { name: `Complete, ${about}` }),
      button('Close without action', close, { name: `Close without action, ${about}` }),
    ];
    return el('li', { className: 'adm-item' }, [
      el('a', {
        className: 'adm-link-inline',
        text: about,
        attrs: { href: personHref(r.identityId) },
      }),
      el('span', { className: 'adm-muted', text: `${kind} · received ${r.receivedOn}` }),
      el('p', { className: 'adm-pills' }, [
        r.acknowledged
          ? mark('Acknowledged', 'ok')
          : mark(`Acknowledge: ${daysLeft(r.ackDaysLeft)}`, r.ackDaysLeft < 3 ? 'warn' : 'mute'),
        mark(`Complete: ${daysLeft(r.daysLeft)}`, r.daysLeft < 7 ? 'warn' : 'mute'),
      ]),
      ...(r.note ? [el('span', { text: r.note })] : []),
      field('Reason, if closing without action', reason, `adm-request-reason-${r.id}`),
      el('div', { className: 'adm-actions-row' }, actions),
    ]);
  }

  function recordForm() {
    const kind = select(KINDS, 'Choose a kind');
    const number = el('input', { attrs: { type: 'number', min: '1', inputmode: 'numeric' } });
    const received = el('input', { attrs: { type: 'date' } });
    const note = el('input', { attrs: { type: 'text', maxlength: '200' } });
    const record = async (node) => {
      const n = Number(number.value);
      if (!kind.value || !Number.isSafeInteger(n) || n < 1 || !received.value) {
        return say('Choose the kind, and give the Seduh number and the date received.', 'error');
      }
      await change(
        node,
        'admin_privacy_request_record',
        {
          p_kind: kind.value,
          p_number: n,
          p_received: received.value,
          p_note: note.value.trim() || null,
        },
        'Request recorded.',
        'adm-requests-heading',
      );
    };
    return el('div', { className: 'adm-form' }, [
      el('h3', { text: 'Record a request' }),
      el('p', {
        className: 'adm-muted',
        text: 'By Seduh number. Someone who never claimed an ID has none: their request is owner SQL (runbook). Put no name, phone or email in the note.',
      }),
      field('Kind of request', kind, 'adm-record-kind'),
      field('Seduh number', number, 'adm-record-number'),
      field('Received on', received, 'adm-record-received'),
      field('Note (optional)', note, 'adm-record-note'),
      el('div', { className: 'adm-actions-row' }, [button('Record request', record)]),
    ]);
  }

  function itemList(rows, row, empty, name) {
    return rows.length === 0
      ? el('p', { text: empty })
      : el('ul', { className: 'adm-items', attrs: { 'aria-label': name } }, rows.map(row));
  }

  function draw() {
    content.replaceChildren(
      figures(data.queue, counts),
      candidatePanels(),
      registerPanel(),
      panel(
        'Disputed results',
        '"This isn’t mine"',
        [itemList(data.disputes, disputeRow, 'No disputes are waiting.', 'Disputed results')],
        { id: 'adm-disputes-heading' },
      ),
      panel(
        'Privacy requests',
        'Acknowledge in 10 days, complete in 30',
        [
          itemList(data.requests, requestRow, 'No requests are open.', 'Open privacy requests'),
          recordForm(),
        ],
        { id: 'adm-requests-heading' },
      ),
    );
  }

  function fail(message) {
    // figures from an earlier read are not left beside an error: they would read as current
    content.replaceChildren();
    setFeedback(feedback, message, 'error', { focus: false });
    return 'failed';
  }

  function clear() {
    content.replaceChildren();
    setFeedback(feedback, '');
    return null;
  }

  // `numbers` is the counts row the screen read: two of the headline figures come from it.
  async function load(numbers) {
    counts = numbers;
    const answers = await Promise.all(READS.map(([name]) => ask(ctx, name, {})));
    if (disposed) return null;
    if (answers.some((answer) => answer.error && isGateRefusal(answer.error))) return 'gate';
    const failed = answers.find((answer) => answer.error);
    if (failed) {
      return fail(failed.error.timedOut ? SLOW_MESSAGE : describeAdminError(failed.error));
    }
    const read = READS.map(([, reader], i) => reader(answers[i].data));
    if (read.includes(null)) return fail(ITEMS_READ_FAILED);
    const [queue, candidates, register, disputes, requests] = read;
    data = { queue, candidates, register, disputes, requests };
    setFeedback(feedback, '');
    draw();
    return 'ok';
  }

  return {
    element,
    load,
    clear,
    unmount() {
      disposed = true;
    },
  };
}
