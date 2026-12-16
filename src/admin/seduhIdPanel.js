// The Seduh ID screen. Two views: the operator screen (`#/seduh-id`: headline figures and open items, from
// seduhIdItems.js; the directory counts below; the feed queue) and one person (`#/seduh-id/person/<id>`,
// seduhIdPerson.js). D-A4 as amended 2026-12-16 (Q1 = b): names only for people with an open item, never a phone
// number, a score or a placing; the database enforces it, the page only draws what it is given.
//
// The counts come from `admin_seduh_id_counts` and are validated BEFORE anything is drawn: a row that is not fourteen
// whole, non-negative numbers draws none of them. A gate refusal draws nothing here (the console is checking access
// again and replaces the panel); any other failure is translated from its stable hint. Text only (`el()`).
import { el, setBusyDisabled } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatDateTime } from './format.js';
import { ask as askAdmin, mayTakeFocus as focusAllowed } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { mountFeedQueue } from './feedQueue.js';
import { mountOpenItems } from './seduhIdItems.js';
import { mountSeduhIdPerson } from './seduhIdPerson.js';
import { pageHead } from './pageHead.js';
import { UUID } from './ids.js';

export const READ_FAILED = 'The Seduh ID numbers could not be read. Try again.';
export const EXPLANATION =
  'Identities are linked by the database. Seduh ID shares nothing with third parties. Every merge, unlink and decision here writes an audit row. Names show only for people with an open item; phone numbers never.';
export const NO_IDENTITIES = 'There are no Seduh ID identities yet.';

// The fourteen figures, in the order the function documents them.
export const COUNT_KEYS = Object.freeze([
  'identities_total',
  'identities_active',
  'identities_opted_out',
  'identities_merged',
  'identities_from_roster',
  'identities_from_archive',
  'identities_orphan',
  'people_total',
  'people_linked',
  'people_blocked',
  'feed_queued',
  'feed_processed',
  'feed_rejected',
  'feed_undone',
]);

// The row as fourteen whole non-negative numbers, or null when it is anything else (extra keys are ignored, not drawn).
export function readCounts(data) {
  const row = Array.isArray(data) && data.length === 1 ? data[0] : null;
  if (row === null || typeof row !== 'object') return null;
  const counts = {};
  for (const key of COUNT_KEYS) {
    const value = row[key];
    if (!Number.isSafeInteger(value) || value < 0) return null;
    counts[key] = value;
  }
  return counts;
}

function group(title, rows, note) {
  const id = `adm-seduh-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  const heading = el('h2', { text: title, attrs: { id } });
  const list = el(
    'dl',
    { className: 'adm-facts' },
    rows.map(([label, value]) =>
      el('div', { className: 'adm-fact' }, [
        el('dt', { text: label }),
        el('dd', { className: 'adm-count', text: String(value) }),
      ]),
    ),
  );
  const children = [heading, list];
  if (note) children.push(el('p', { className: 'adm-muted', text: note }));
  return el('section', { className: 'adm-section', attrs: { 'aria-labelledby': id } }, children);
}

// What is drawn for a set of counts: the identity groups only when there are identities (an empty directory says so
// instead of a wall of zeros), the people group always (people exist without any identity).
export function countGroups(counts) {
  const groups = [];
  if (counts.identities_total === 0) {
    groups.push(el('p', { text: NO_IDENTITIES, attrs: { 'data-empty': 'true' } }));
  } else {
    groups.push(
      group('Identities', [
        ['Identities in total', counts.identities_total],
        ['Active', counts.identities_active],
        ['Opted out (name removed)', counts.identities_opted_out],
        ['Merged into another identity', counts.identities_merged],
      ]),
      group('Where they came from', [
        ['From organiser rosters', counts.identities_from_roster],
        ['From published results (archive)', counts.identities_from_archive],
      ]),
      group(
        'Needs a look',
        [['Identities with no linked person', counts.identities_orphan]],
        'An identity that no person in any organisation is linked to. Merged identities are not counted.',
      ),
    );
  }
  groups.push(
    group('People in organisations', [
      ['People in all organisations', counts.people_total],
      ['Linked to an identity', counts.people_linked],
      ['Not linked', counts.people_total - counts.people_linked],
      ['Blocked from linking by the owner', counts.people_blocked],
    ]),
    group(
      'Published podiums and Seduh ID',
      [
        ['Waiting for the owner to review', counts.feed_queued],
        ['Reviewed and run', counts.feed_processed],
        ['Declined by the owner', counts.feed_rejected],
        ['Undone after a run', counts.feed_undone],
      ],
      'Published podiums are queued here when the feed is on. Whether a queued podium creates records on its own or only when the owner runs it depends on the feed mode, which is set in SQL.',
    ),
  );
  return groups;
}

// '#/seduh-id/person/<uuid>' is one person; anything else under the panel is the main screen.
export function personRoute(hash) {
  const [, , view, id] = String(hash ?? '').split('/');
  return view === 'person' && UUID.test(id ?? '') ? id : null;
}

export function mountSeduhIdPanel(host, ctx) {
  let shown = personRoute(window.location.hash);
  let view = mountView(shown);

  function mountView(id) {
    return id ? mountSeduhIdPerson(host, ctx, id) : mountMain(host, ctx);
  }
  function onHashChange() {
    if (!window.location.hash.startsWith('#/seduh-id')) return;
    const next = personRoute(window.location.hash);
    if (next === shown) return;
    shown = next;
    view.unmount();
    view = mountView(next);
    host.querySelector('h1')?.focus();
  }
  window.addEventListener('hashchange', onHashChange);

  return {
    unmount() {
      window.removeEventListener('hashchange', onHashChange);
      view.unmount();
    },
  };
}

function mountMain(host, ctx) {
  let disposed = false;
  let running = null;
  let asked = false; // the person pressed Refresh or Retry: the control they used is gone after the load

  const title = el('h1', {
    text: 'Seduh ID',
    attrs: { tabindex: '-1', 'data-heading': 'true' },
  });
  const intro = el('p', { className: 'adm-muted', text: EXPLANATION });
  const feedback = feedbackRegion();
  // Said to a screen reader and never shown: that the numbers arrived.
  const status = el('div', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const content = el('div', { className: 'adm-panel-body' });
  const items = mountOpenItems(ctx, () => load());
  const queue = mountFeedQueue(ctx);
  const footer = el('div', { className: 'adm-panel-body' });
  const refresh = el('button', {
    className: 'btn btn-outline tap-target',
    text: 'Refresh numbers',
    attrs: { type: 'button' },
  });
  refresh.addEventListener('click', () => {
    if (running) return;
    asked = true;
    load();
  });
  const body = el('div', { className: 'adm-panel-body' }, [
    items.element,
    content,
    queue.element,
    footer,
  ]);
  host.replaceChildren(
    pageHead('One person, every organisation', title),
    intro,
    feedback,
    status,
    body,
  );

  const mayTakeFocus = () => focusAllowed(host);
  const messageFor = (error) => (error?.timedOut ? SLOW_MESSAGE : describeAdminError(error));

  function stepAside() {
    host.replaceChildren();
  }

  function showFailure(message) {
    // Figures from an earlier load are not left beside an error: they would read as current.
    content.replaceChildren();
    setFeedback(feedback, message, 'error', { focus: false });
    const retry = el('button', {
      className: 'btn btn-primary tap-target',
      text: 'Retry',
      attrs: { type: 'button' },
    });
    retry.addEventListener('click', () => {
      setBusyDisabled(retry, true);
      asked = true;
      load();
    });
    footer.replaceChildren(retry);
    // The message is read by its live region; the Retry is what the person needs next.
    if (mayTakeFocus()) retry.focus();
  }

  // A read already running may predate a change: wait for it, then read once more.
  async function load() {
    while (running) await running;
    if (disposed) return 'gone';
    running = read();
    try {
      return await running;
    } finally {
      running = null;
    }
  }

  async function read() {
    setFeedback(feedback, '');
    setBusyDisabled(refresh, true);
    // Numbers already on screen stay until the new ones arrive.
    footer.replaceChildren(el('p', { className: 'adm-muted', text: 'Loading…' }));
    const [answer, queueOutcome] = await Promise.all([
      askAdmin(ctx, 'admin_seduh_id_counts', {}),
      queue.load(),
    ]);
    if (disposed) return 'gone';
    if (queueOutcome === 'gate') {
      stepAside();
      return 'gate';
    }
    const counts = answer.error ? null : readCounts(answer.data);
    // the open items are read only once the counts are good: nothing is left beside a failure
    const itemsOutcome = counts === null ? items.clear() : await items.load(counts);
    if (disposed) return 'gone';
    if (itemsOutcome === 'gate') {
      stepAside();
      return 'gate';
    }
    footer.replaceChildren();
    setBusyDisabled(refresh, false);
    if (answer.error) {
      if (isGateRefusal(answer.error)) {
        stepAside();
        return 'gate';
      }
      showFailure(messageFor(answer.error));
      return 'failed';
    }
    if (counts === null) {
      showFailure(READ_FAILED);
      return 'failed';
    }
    content.replaceChildren(...countGroups(counts));
    footer.replaceChildren(
      el('p', { className: 'adm-muted', text: `Counted at ${formatDateTime(new Date())}.` }),
      refresh,
    );
    status.textContent = `Seduh ID numbers loaded: ${counts.identities_total} identities, ${counts.people_total} people.`;
    // After a Refresh or Retry press the control the person used is gone, so focus goes to Refresh; a first load leaves focus on the heading.
    if (asked && mayTakeFocus()) refresh.focus();
    asked = false;
    return itemsOutcome === 'ok' ? 'ok' : 'failed';
  }

  load();

  return {
    unmount() {
      disposed = true;
      queue.unmount();
      items.unmount();
      host.replaceChildren();
    },
  };
}
