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
import { ask as askAdmin, mayTakeFocus as focusAllowed } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { mountFeedQueue } from './feedQueue.js';
import { mountClaimRates } from './claimRates.js';
import { mountLinkRequests } from './linkRequests.js';
import { mountOpenItems } from './seduhIdItems.js';
import { mountSeduhIdPerson } from './seduhIdPerson.js';
import { pageHead } from './pageHead.js';
import { UUID } from './ids.js';
import { readSignups } from './seduhIdData.js';

export const READ_FAILED = 'The Seduh ID numbers could not be read. Try again.';
export const EXPLANATION =
  'One record per person, across every organisation. Names show only for people with an open item, or when you type their exact Seduh number in the search bar. Never a phone number, and every change here is logged.';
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

const clock = (date) =>
  date.toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Brunei',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

function card(title, big, small, ...rest) {
  return el('section', { className: 'adm-card-panel adm-stat' }, [
    el('h2', { text: title }),
    el('p', { className: 'adm-stat-big' }, [
      el('span', { className: 'adm-kpi-value', text: String(big) }),
      el('span', { className: 'adm-muted', text: small }),
    ]),
    ...rest,
  ]);
}
const line = (text) => el('p', { className: 'adm-muted', text });

// Where the Seduh IDs came from, said only for the sources that have any: organiser rosters, published results, and people who
// signed up on their own (no roster, no phone). `selfSignup` comes from admin_seduh_signups when it was read; otherwise it is
// what the other two sources leave over.
export function sourceLine(counts, selfSignup = null) {
  const total = counts.identities_total;
  const roster = counts.identities_from_roster;
  const archive = counts.identities_from_archive;
  const self = selfSignup ?? Math.max(0, total - roster - archive);
  const parts = [];
  if (roster > 0) parts.push(`${roster} from organiser rosters`);
  if (archive > 0) parts.push(`${archive} from published results`);
  if (self > 0) parts.push(`${self} signed up themselves`);
  return parts.length === 0 ? '' : `${parts.join(', ')}.`;
}

// Who has a page: Seduh IDs with an open account, split by how the account started, and how many joined lately.
export function signupCard(signups) {
  const { accounts_open: open, identities_active: active } = signups;
  return card(
    'Have a Seduh ID page',
    open,
    `of ${active} active Seduh IDs`,
    el('progress', {
      className: 'adm-progress',
      attrs: {
        max: String(Math.max(active, 1)),
        value: String(Math.min(open, Math.max(active, 1))),
        'aria-label': 'Seduh IDs with an account',
        'aria-valuetext': `${open} of ${active}`,
      },
    }),
    line(
      `${signups.accounts_organiser_link} through an organiser’s claim link, ${signups.accounts_self_signup} signed up themselves.`,
    ),
    line(`${signups.joined_today} joined today, ${signups.joined_7_days} in the last 7 days.`),
  );
}

// The things worth a glance: how many Seduh IDs there are, how many have a page, and how much of the organisers' people is linked.
export function summaryCards(counts, multiOrg = 0, signups = null) {
  const total = counts.identities_total;
  const from = sourceLine(counts, signups?.identities_self_signup ?? null);
  const withoutPerson = Math.max(
    0,
    counts.identities_orphan - (signups?.identities_self_signup ?? 0),
  );
  const ids =
    total === 0
      ? card('Seduh IDs', 0, 'yet', line(NO_IDENTITIES))
      : card(
          'Seduh IDs',
          counts.identities_active,
          'active',
          ...(from ? [line(from)] : []),
          ...(multiOrg > 0 ? [line(`${multiOrg} in two or more organisations.`)] : []),
          ...(withoutPerson > 0 ? [line(`${withoutPerson} with no linked person.`)] : []),
        );
  const rest = counts.people_total - counts.people_linked;
  const people = card(
    'Organisers’ people',
    counts.people_linked,
    `of ${counts.people_total} linked to a Seduh ID`,
    el('progress', {
      className: 'adm-progress',
      attrs: {
        max: String(Math.max(counts.people_total, 1)),
        value: String(counts.people_linked),
        'aria-label': 'People linked to a Seduh ID',
        'aria-valuetext': `${counts.people_linked} of ${counts.people_total}`,
      },
    }),
    line(
      `${rest} not linked. ${counts.people_blocked > 0 ? `${counts.people_blocked} blocked from linking.` : 'None are blocked.'}`,
    ),
  );
  return el('div', { className: 'adm-stats' }, [
    ids,
    ...(signups ? [signupCard(signups)] : []),
    people,
  ]);
}

const podiumLine = (counts) =>
  `Published podiums: ${counts.feed_processed} approved, ${counts.feed_queued > 0 ? `${counts.feed_queued} waiting` : 'none waiting'}`;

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
  const summaries = el('div', { className: 'adm-panel-body' });
  const queue = mountFeedQueue(ctx, { changed: () => load() });
  const podiumSummary = el('summary', { className: 'tap-target' });
  const podiums = el('details', { className: 'adm-fold' }, [podiumSummary, queue.element]);
  const allCounts = el('div', { className: 'adm-panel-body' });
  const everything = el('details', { className: 'adm-fold' }, [
    el('summary', { className: 'tap-target', text: 'All counts' }),
    allCounts,
  ]);
  const claims = mountClaimRates(ctx);
  const claimsFold = el('details', { className: 'adm-fold' }, [
    el('summary', { className: 'tap-target', text: 'Claim rate by organisation' }),
    claims.element,
  ]);
  const items = mountOpenItems(ctx, () => load(), {
    reviewPodiums: () => {
      podiums.open = true;
      queue.element.querySelector('h2').focus();
    },
  });
  const linkRequests = mountLinkRequests(ctx, () => load());
  const footer = el('div', { className: 'adm-panel-body' });
  const updated = el('span', { className: 'adm-muted' });
  const refresh = el('button', {
    className: 'btn btn-outline tap-target',
    text: 'Refresh',
    attrs: { type: 'button' },
  });
  refresh.addEventListener('click', () => {
    if (running) return;
    asked = true;
    load();
  });
  // Figures are hidden until the numbers are good. The queue has its own read, so it stays once the first load ends.
  summaries.hidden = true;
  everything.hidden = true;
  podiums.hidden = true;
  let queuedOpened = false;
  const body = el('div', { className: 'adm-panel-body' }, [
    linkRequests.element,
    items.element,
    summaries,
    claimsFold,
    podiums,
    everything,
    footer,
  ]);
  host.replaceChildren(
    pageHead('One person, every organisation', title, [updated, refresh]),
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
    summaries.hidden = true;
    everything.hidden = true;
    podiumSummary.textContent = 'Published podiums';
    summaries.replaceChildren();
    allCounts.replaceChildren();
    updated.textContent = '';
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
    const [answer, queueOutcome, claimsOutcome, signupsAnswer] = await Promise.all([
      askAdmin(ctx, 'admin_seduh_id_counts', {}),
      queue.load(),
      claims.load(),
      askAdmin(ctx, 'admin_seduh_signups', {}),
    ]);
    if (disposed) return 'gone';
    if (queueOutcome === 'gate' || claimsOutcome === 'gate' || isGateRefusal(signupsAnswer.error)) {
      stepAside();
      return 'gate';
    }
    const counts = answer.error ? null : readCounts(answer.data);
    // the sign-up card is extra: if it cannot be read it is left out, and the rest still draws
    const signups = signupsAnswer.error ? null : readSignups(signupsAnswer.data);
    // the open items are read only once the counts are good: nothing is left beside a failure
    // its own read and its own message: a failure here never hides the rest of the screen
    linkRequests.load();
    const itemsOutcome = counts === null ? items.clear() : await items.load(counts);
    if (disposed) return 'gone';
    if (itemsOutcome === 'gate') {
      stepAside();
      return 'gate';
    }
    footer.replaceChildren();
    setBusyDisabled(refresh, false);
    podiums.hidden = false;
    // a queue that could not be read says so where it can be seen
    if (queueOutcome === 'failed') podiums.open = true;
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
    summaries.replaceChildren(summaryCards(counts, items.multiOrg(), signups));
    allCounts.replaceChildren(...countGroups(counts));
    podiumSummary.textContent = podiumLine(counts);
    // opened once for work waiting; after that the fold is the person's
    if (counts.feed_queued > 0 && !queuedOpened) {
      podiums.open = true;
      queuedOpened = true;
    }
    summaries.hidden = false;
    everything.hidden = false;
    updated.textContent = `Updated ${clock(new Date())}`;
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
      claims.unmount();
      items.unmount();
      host.replaceChildren();
    },
  };
}
