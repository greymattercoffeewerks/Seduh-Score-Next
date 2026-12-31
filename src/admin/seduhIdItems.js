// The open items on the Seduh ID screen (Admin World W7; D-A4 as amended 2026-12-16, Q1 = b): first what needs a
// decision (most urgent first), then only the sections that have something in them: privacy requests, disputed results,
// the merge candidate with how the person connects, and the register of people with open items. Every change goes to one audited admin function, then everything is read again from the database: the
// screen never draws what it believes it did.
import { el } from '../core/dom.js';
import { statusMark } from '../core/vocabulary.js';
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
  readClaimRequest,
  readStuckClaim,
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
  ['admin_claim_requests', (data) => readRows(data, readClaimRequest)],
  ['admin_claim_stuck', (data) => readRows(data, readStuckClaim)],
];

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

export function mountOpenItems(ctx, reload, { reviewPodiums } = {}) {
  let disposed = false;
  let skipped = 0;
  let recording = false; // the "record a privacy request" form is shown on request
  let data = null;
  let counts = null;
  const feedback = feedbackRegion();
  const content = el('div', { className: 'adm-panel-body' });
  const element = el('div', { className: 'adm-panel-body' }, [feedback, content]);
  const say = (message, tone) => setFeedback(feedback, message, tone);
  const write = createWriter(ctx, say);
  const focusHeading = (id) =>
    (
      element.querySelector(`#${id}`) ??
      element.querySelector('#adm-needs-heading') ??
      feedback
    ).focus();

  async function change(node, name, args, done, headingId) {
    await write(node, name, args, async () => {
      if (disposed) return;
      if (name === 'admin_privacy_request_record') recording = false;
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

  function recordToggle() {
    const node = button('Record a privacy request', () => {
      recording = !recording;
      draw();
      if (recording) element.querySelector('#adm-record-kind').focus();
      else element.querySelector('.adm-record-toggle').focus();
    });
    node.classList.add('adm-record-toggle');
    node.setAttribute('aria-expanded', String(recording));
    return node;
  }

  // One line per kind of open item, most urgent first. Nothing open says so.
  function needsCard() {
    const { queue, disputes, requests, claims, stuck } = data;
    const waiting = counts?.feed_queued ?? 0;
    const total =
      queue.requests_open +
      queue.disputes_pending +
      queue.candidates +
      waiting +
      claims.length +
      stuck.length;
    const heading = (text) =>
      el('h2', { text, attrs: { id: 'adm-needs-heading', tabindex: '-1' } });
    if (total === 0) {
      return el('section', { className: 'adm-card-panel adm-needs adm-needs-none' }, [
        statusMark('done', 'All clear', { light: true }),
        el('div', { className: 'adm-need-text' }, [
          heading('Nothing needs you today'),
          el('p', {
            className: 'adm-muted',
            text: 'No podiums to review, possible duplicates, disputed results, claims or privacy requests.',
          }),
        ]),
        recordToggle(),
      ]);
    }
    const line = (count, title, detail, go, extra) =>
      el('li', { className: 'adm-need' }, [
        el('span', { className: 'adm-need-n', text: String(count) }),
        el('div', { className: 'adm-need-text' }, [
          el('strong', { text: title }),
          el('span', { className: 'adm-muted', text: detail }),
        ]),
        ...(extra ? [extra] : []),
        go,
      ]);
    const open = (text, id, name) =>
      button(text, () => focusHeading(id), { primary: true, name: `${text}: ${name}` });
    const lines = [];
    const n = queue.requests_open;
    if (n > 0) {
      const first = requests[0];
      const days = queue.oldestDaysLeft;
      lines.push(
        line(
          n,
          n === 1 ? 'Privacy request' : 'Privacy requests',
          first
            ? [
                KINDS.find(([value]) => value === first.kind)?.[1] ?? first.kind,
                first.name,
                first.number === null ? null : seduhNumber(first.number),
              ]
                .filter(Boolean)
                .join(' · ')
            : 'Open',
          open('Open', 'adm-requests-heading', 'privacy requests'),
          days === null ? null : mark(daysLeft(days), days < 7 ? 'warn' : 'mute'),
        ),
      );
    }
    if (claims.length > 0) {
      const first = claims[0];
      lines.push(
        line(
          claims.length,
          claims.length === 1 ? 'Claim waiting for approval' : 'Claims waiting for approval',
          `${first.name ?? 'A person'} · ${first.orgName}`,
          open('Decide', 'adm-claims-heading', 'claims waiting for approval'),
        ),
      );
    }
    if (stuck.length > 0) {
      const first = stuck[0];
      lines.push(
        line(
          stuck.length,
          stuck.length === 1 ? 'Stuck claim' : 'Stuck claims',
          `${first.name ?? 'A person'} · ${first.orgName}`,
          open('Look', 'adm-stuck-heading', 'stuck claims'),
        ),
      );
    }
    if (queue.disputes_pending > 0) {
      const first = disputes[0];
      lines.push(
        line(
          queue.disputes_pending,
          queue.disputes_pending === 1 ? 'Disputed result' : 'Disputed results',
          first ? `${first.name ?? seduhNumber(first.number)} · ${first.orgName}` : 'Waiting',
          open('Decide', 'adm-disputes-heading', 'disputed results'),
        ),
      );
    }
    if (queue.candidates > 0) {
      const best = Math.max(0, ...data.candidates.map((c) => c.score));
      lines.push(
        line(
          queue.candidates,
          queue.candidates === 1 ? 'Possible duplicate' : 'Possible duplicates',
          `Strongest match ${best} out of 100`,
          open('Compare', 'adm-merge-heading', 'possible duplicates'),
        ),
      );
    }
    if (waiting > 0) {
      lines.push(
        line(
          waiting,
          waiting === 1 ? 'Published podium to review' : 'Published podiums to review',
          'Names and places, waiting for you',
          button('Review', () => reviewPodiums?.(), {
            primary: true,
            name: 'Review: published podiums',
          }),
        ),
      );
    }
    return el('section', { className: 'adm-card-panel adm-needs' }, [
      el('div', { className: 'adm-card-head' }, [
        heading(total === 1 ? '1 thing needs your decision' : `${total} things need your decision`),
        recordToggle(),
      ]),
      el(
        'ul',
        { className: 'adm-need-list', attrs: { 'aria-label': 'Needs your decision' } },
        lines,
      ),
    ]);
  }

  function candidatePanels() {
    const list = data.candidates;
    const at = skipped % list.length;
    const c = list[at];
    const reason = select(REASONS, 'Choose a reason');
    reason.dataset.pair = `${c.kept.id} ${c.merged.id}`;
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
    const comparison = panel(`Merge candidate ${at + 1} of ${list.length}`, '', body, {
      id: 'adm-merge-heading',
    });
    // a drawing of nothing only adds noise
    if (c.kept.organisations.length + c.merged.organisations.length === 0) return comparison;
    return el('div', { className: 'adm-pair' }, [
      comparison,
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
    const table = el(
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
    return el('details', { className: 'adm-fold' }, [
      el('summary', {
        className: 'tap-target',
        text: `People with something open (${rows.length})`,
      }),
      table,
    ]);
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
        confirmLabel: wrong ? 'Unlink' : 'The result stands',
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

  const CLAIM_WHY = {
    no_roster_email:
      'The organiser has no email on file for them, so nothing shows who is claiming.',
    email_edited: 'The organiser added or changed their email after creating the person.',
  };

  const CLAIM_HINT = {
    registration:
      "Hint: their login email matches a registration for this organiser. Anyone can register with another person's phone, so this does not prove it is them.",
    roster:
      'Hint: their login email matches an email on the roster. It is not proof; confirm with the organiser or the person.',
    admin_fixed:
      'Hint: the roster email was set by an admin from this login’s own attempt (see the audit log), so it is no evidence. Rely on your own check with the person.',
    none: "Hint: their login email appears nowhere on the organiser's registrations or roster.",
  };

  function claimRow(c) {
    const about = `${c.name ?? 'A person'} (${c.handle})`;
    const note = el('input', { attrs: { type: 'text', maxlength: '200' } });
    const decide = (outcome, done) => async (node) => {
      if (!note.value.trim())
        return say('Write a short note about how you checked first.', 'error');
      const approve = outcome === 'approve';
      const sure = await confirmDialog({
        title: approve ? 'Approve this claim?' : 'Reject this claim?',
        body: approve
          ? `${about} becomes the owner of this Seduh ID. Only approve once you have confirmed with the organiser or the person that this is them.`
          : 'The claim is refused and the link is cancelled. The organiser can send a new link.',
        confirmLabel: approve ? 'Approve' : 'Reject',
      });
      if (!sure || disposed) return;
      await change(
        node,
        'admin_claim_decide',
        { p_id: c.id, p_outcome: outcome, p_note: note.value.trim() },
        done,
        'adm-claims-heading',
      );
    };
    return el('li', { className: 'adm-item' }, [
      el('strong', { text: about }),
      el('span', {
        className: 'adm-muted',
        text: `${c.orgName} · ${c.requestedAt ? `asked ${formatDateTime(c.requestedAt)}` : 'asked'}`,
      }),
      el('span', { text: CLAIM_WHY[c.reason] }),
      el('span', { className: 'adm-muted', text: CLAIM_HINT[c.emailHint] ?? CLAIM_HINT.none }),
      field('Note (how you checked)', note, `adm-claim-note-${c.id}`),
      el('div', { className: 'adm-actions-row' }, [
        button('Approve', decide('approve', 'Approved: the Seduh ID is theirs.'), {
          name: `Approve the claim, ${about}`,
        }),
        button('Reject', decide('reject', 'Rejected: the link was cancelled.'), {
          name: `Reject the claim, ${about}`,
        }),
      ]),
    ]);
  }

  // A claim that is stuck: refused at the last step, or codes sent and nobody claimed. The attempted email is MASKED.
  function stuckRow(c) {
    const about = c.name ?? 'A person';
    const tried = c.emailMasked ? ` with ${c.emailMasked}` : '';
    const when = c.lastAt ? formatDateTime(c.lastAt) : null;
    const parts = [
      el('strong', { text: about }),
      el('a', {
        className: 'adm-link-inline',
        text: 'Open person',
        attrs: { href: personHref(c.identityId), 'aria-label': `Open ${about}` },
      }),
      el('span', {
        className: 'adm-muted',
        text: `${c.orgName} · link ends ${c.expiresAt ? formatDateTime(c.expiresAt) : 'later'}`,
      }),
    ];
    if (c.kind === 'no_claim') {
      parts.push(
        el('span', {
          text: `${plural(c.codeSends, 'code')} emailed for this link and nobody has claimed${when ? `, the last on ${when}` : ''}.`,
        }),
        el('span', {
          className: 'adm-muted',
          text: 'Next step: the email on file may have a typo, or they cannot open that inbox. Ask the organiser to check it with the person.',
        }),
      );
      return el('li', { className: 'adm-item' }, parts);
    }
    if (c.reason === 'organiser_cannot_claim') {
      parts.push(
        el('span', {
          text: `Refused ${plural(c.attempts, 'time')}${when ? `, last on ${when}` : ''}: they signed in${tried}, a login that belongs to the organisation that holds this person.`,
        }),
        el('span', {
          className: 'adm-muted',
          text: 'Next step: nothing to fix here. The person must open the link and sign in with their own email, not an organiser login.',
        }),
      );
      return el('li', { className: 'adm-item' }, parts);
    }
    const note = el('input', { attrs: { type: 'text', maxlength: '200' } });
    const accept = async (node) => {
      if (!note.value.trim())
        return say('Write a short note about how you checked first.', 'error');
      // the full address is read at this moment from the login (never stored here) and the view is logged
      const shown = await ask(ctx, 'admin_claim_reveal_email', { p_refusal: c.refusalId });
      if (disposed) return;
      if (shown.error || typeof shown.data !== 'string')
        return say(describeAdminError(shown.error), 'error');
      const sure = await confirmDialog({
        title: 'Accept this email?',
        body: `${about} signed in with ${shown.data}. Accepting replaces the organiser's email for them with this address. Phone them on the number you already hold and check that this address is theirs before you accept. Their claim then waits here for your approval.`,
        confirmLabel: 'Accept this email',
      });
      if (!sure || disposed) return;
      await change(
        node,
        'admin_claim_fix_email',
        { p_refusal: c.refusalId, p_expected: shown.data, p_note: note.value.trim() },
        'Done: the roster email was changed and the change is in the audit log. Their claim now waits for your approval.',
        'adm-stuck-heading',
      );
    };
    parts.push(
      el('span', {
        text: `Refused ${plural(c.attempts, 'time')}${when ? `, last on ${when}` : ''}: they signed in${tried}, which is not the email the organiser has for them.`,
      }),
      el('span', {
        className: 'adm-muted',
        text: 'Next step: confirm with the person, on the phone number you hold, that this is their email. If it is, accept it; they then press the same link again. If it is not, leave it: the organiser can correct the roster.',
      }),
      field('Note (how you checked)', note, `adm-stuck-note-${c.refusalId}`),
      el('div', { className: 'adm-actions-row' }, [
        button('Accept this email', accept, { name: `Accept this email, ${about}` }),
      ]),
    );
    return el('li', { className: 'adm-item' }, parts);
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

  const itemList = (rows, row, name) =>
    el('ul', { className: 'adm-items', attrs: { 'aria-label': name } }, rows.map(row));

  // Only what has something in it is drawn: an empty section is noise on a quiet day.
  // A redraw (the record toggle, Skip, a podium decided) keeps what the person had typed or opened. A control is
  // known by its id and, for the merge reason, the pair it was chosen for.
  const keyOf = (control) => `${control.id}|${control.dataset.pair ?? ''}`;
  function draw() {
    const typed = new Map(
      [...content.querySelectorAll('input, select')].map((c) => [keyOf(c), c.value]),
    );
    const registerOpen = content.querySelector('details')?.open === true;
    paint();
    for (const control of content.querySelectorAll('input, select')) {
      const value = typed.get(keyOf(control));
      if (value) control.value = value;
    }
    const fold = content.querySelector('details');
    if (fold) fold.open = registerOpen;
  }

  function paint() {
    const { requests, disputes, candidates, register, claims, stuck } = data;
    content.replaceChildren(
      needsCard(),
      ...(recording
        ? [panel('Record a privacy request', '', [recordForm()], { id: 'adm-record-heading' })]
        : []),
      ...(claims.length > 0
        ? [
            panel(
              'Claims waiting for approval',
              'Nothing independent backs these',
              [itemList(claims, claimRow, 'Claims waiting for approval')],
              { id: 'adm-claims-heading' },
            ),
          ]
        : []),
      ...(stuck.length > 0
        ? [
            panel(
              'Stuck claims',
              'Refused at the last step, or codes sent and no claim',
              [itemList(stuck, stuckRow, 'Stuck claims')],
              { id: 'adm-stuck-heading' },
            ),
          ]
        : []),
      ...(requests.length > 0
        ? [
            panel(
              'Privacy requests',
              'Acknowledge in 10 days, complete in 30',
              [itemList(requests, requestRow, 'Open privacy requests')],
              { id: 'adm-requests-heading' },
            ),
          ]
        : []),
      ...(disputes.length > 0
        ? [
            panel(
              'Disputed results',
              '"This isn’t mine"',
              [itemList(disputes, disputeRow, 'Disputed results')],
              { id: 'adm-disputes-heading' },
            ),
          ]
        : []),
      ...(candidates.length > 0 ? [candidatePanels()] : []),
      ...(register.length > 0 ? [registerPanel()] : []),
    );
  }

  function fail(message) {
    // figures from an earlier read are not left beside an error: they would read as current
    data = null;
    content.replaceChildren();
    setFeedback(feedback, message, 'error', { focus: false });
    return 'failed';
  }

  function clear() {
    data = null;
    content.replaceChildren();
    setFeedback(feedback, '');
    return null;
  }

  // `numbers` is the counts row the screen read: the podiums waiting come from it.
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
    const [queue, candidates, register, disputes, requests, claims, stuck] = read;
    data = { queue, candidates, register, disputes, requests, claims, stuck };
    setFeedback(feedback, '');
    draw();
    return 'ok';
  }

  return {
    element,
    load,
    clear,
    multiOrg: () => data?.queue.multi_org ?? 0,
    unmount() {
      disposed = true;
    },
  };
}
