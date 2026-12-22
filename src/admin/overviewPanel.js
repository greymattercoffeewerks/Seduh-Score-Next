// The World overview (Admin World W2, `#/overview`): the operator's first screen. A strip of four figures, what needs their
// decision, and the events run per week. COUNTS ONLY, from three admin reads (`admin_world_summary`, `admin_event_activity`,
// `admin_attention_list`); the page adds an organisation's NAME from the list it already reads (`admin_list_orgs`), never an
// event name, a person, a phone or an email (D-A4). Not built yet: the sparklines, the cross-organisation share, the country
// counts and the Platform health panel.
//
// Every request goes through panelRequest.js `ask` (it never rejects). A gate refusal draws nothing here (the console is
// checking access again); any other failure is translated by describeAdminError from its hint. Every answer is validated
// BEFORE anything is drawn: an answer of the wrong shape draws none of it. Text only (`el()`), never innerHTML.
import { el } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatName } from './planFormat.js';
import { plural } from './format.js';
import { ask, mayTakeFocus as focusAllowed } from './panelRequest.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { UUID } from './ids.js';

export const READ_FAILED = 'The overview could not be read. Try again.';
export const NOTHING_NEEDS_YOU = 'Nothing needs you. New items appear here as they happen.';
const WEEKS = 12;
const HOUR_MS = 3600000;

const whole = (value) => Number.isSafeInteger(value) && value >= 0;

// The summary as the shape the page draws, or null when it is anything else.
export function readSummary(data) {
  const orgs = data?.orgs;
  const ids = data?.identities;
  const running = data?.events_running;
  const feed = data?.feed;
  if (!orgs || !ids || !running || !feed) return null;
  if (
    ![
      orgs.total,
      orgs.new_90d,
      orgs.active_30d,
      ids.active,
      ids.new_30d,
      running.test,
      feed.queued,
    ].every(whole)
  )
    return null;
  const byFormat = running.by_format;
  if (!byFormat || typeof byFormat !== 'object' || Array.isArray(byFormat)) return null;
  const formats = Object.entries(byFormat);
  if (!formats.every(([, n]) => whole(n))) return null;
  if (typeof feed.mode !== 'string') return null;
  return {
    orgs: { total: orgs.total, new90: orgs.new_90d, active30: orgs.active_30d },
    ids: { active: ids.active, new30: ids.new_30d },
    running: { formats, test: running.test, total: formats.reduce((sum, [, n]) => sum + n, 0) },
    feed: { mode: feed.mode, queued: feed.queued },
  };
}

// The weekly rows ({ week, format, n }), or null when any row is not one.
export function readActivity(data) {
  if (!Array.isArray(data)) return null;
  const rows = [];
  for (const row of data) {
    if (typeof row?.week !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.week)) return null;
    if (typeof row.format !== 'string' || !whole(row.n)) return null;
    rows.push({ week: row.week, format: row.format, n: row.n });
  }
  return rows;
}

// The attention items this page knows how to draw; a kind it does not know is left out, not guessed at.
export function readAttention(data) {
  if (!Array.isArray(data)) return null;
  const items = [];
  for (const row of data) {
    if (row?.kind === 'window_ending') {
      if (!UUID.test(String(row.org_id ?? '')) || !UUID.test(String(row.ref_id ?? ''))) return null;
      if (Number.isNaN(Date.parse(row.due_at))) return null;
      items.push({ kind: 'window_ending', orgId: row.org_id, dueAt: row.due_at });
    } else if (row?.kind === 'feed_queue') {
      if (!whole(row.count)) return null;
      items.push({ kind: 'feed_queue', count: row.count, openedAt: row.opened_at ?? null });
    } else if (row?.kind === 'identity_candidates') {
      if (!whole(row.count) || !whole(row.strong)) return null;
      items.push({ kind: 'identity_candidates', count: row.count, strong: row.strong });
    } else if (row?.kind === 'privacy_requests') {
      if (!whole(row.count) || Number.isNaN(Date.parse(row.due_at))) return null;
      items.push({ kind: 'privacy_requests', count: row.count, dueAt: row.due_at });
    } else if (row?.kind === 'disputes') {
      if (!whole(row.count)) return null;
      items.push({ kind: 'disputes', count: row.count, openedAt: row.opened_at ?? null });
    } else if (row?.kind === 'claims') {
      if (!whole(row.count)) return null;
      items.push({ kind: 'claims', count: row.count, openedAt: row.opened_at ?? null });
    } else if (row?.kind === 'results_review') {
      if (!whole(row.count)) return null;
      items.push({ kind: 'results_review', count: row.count, openedAt: row.opened_at ?? null });
    }
  }
  return items;
}

// "closes in 3 h" / "closes in under an hour"
export function closesIn(dueAt, now = Date.now()) {
  const hours = Math.ceil((Date.parse(dueAt) - now) / HOUR_MS);
  if (hours <= 1) return 'closes in under an hour';
  return `closes in ${hours} h`;
}

// "30-day clock ends in 25 days" / "ends today" / "has run out": whole Brunei calendar days from today to the due day.
const bruneiDay = (ms) =>
  Date.parse(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Brunei' }).format(ms) + 'T00:00:00Z',
  );
export function clockEnds(dueAt, now = Date.now()) {
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return '';
  const days = Math.round((bruneiDay(due) - bruneiDay(now)) / (24 * HOUR_MS));
  if (days < 0) return '30-day clock has run out';
  if (days === 0) return '30-day clock ends today';
  return `30-day clock ends in ${plural(days, 'day')}`;
}

export function waitedFor(openedAt, now = Date.now()) {
  const ms = now - Date.parse(openedAt);
  if (Number.isNaN(ms) || ms < 0) return '';
  const days = Math.floor(ms / (24 * HOUR_MS));
  if (days >= 1) return `oldest queued ${plural(days, 'day')} ago`;
  return 'oldest queued today';
}

// The date line, in Brunei time: "Saturday 5 December 2026 · BNT".
export function dateLine(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Brunei',
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.weekday} ${parts.day} ${parts.month} ${parts.year} · BNT`;
}

function figure(label, value, line) {
  return el(
    'div',
    { className: 'adm-fact' },
    [
      el('dt', { text: label }),
      el('dd', { className: 'adm-count', text: String(value) }),
      line ? el('dd', { className: 'adm-muted', text: line }) : null,
    ].filter(Boolean),
  );
}

function figures(summary, needs) {
  const { orgs, ids, running, feed } = summary;
  const byFormat = running.formats.map(([f, n]) => `${n} ${formatName(f)}`);
  if (running.test > 0) byFormat.push(`${running.test} test`);
  return el('dl', { className: 'adm-facts adm-world-figures' }, [
    figure(
      'Organisations',
      orgs.total,
      `+${orgs.new90} in 90 days · ${orgs.active30} with a recent event`,
    ),
    figure('Seduh IDs', ids.active, `+${ids.new30} in 30 days · feed ${feed.mode}`),
    figure('Events running now', running.total, byFormat.join(' · ') || 'none running'),
    figure('Needs you', needs, needs === 0 ? 'nothing waiting' : 'see the list below'),
  ]);
}

// A Seduh ID line in the list: counts and a date, never a name; the button opens the Seduh ID screen, where the open items are.
function seduhRow(title, detail, action) {
  return el('li', { className: 'adm-member' }, [
    el('span', { className: 'adm-member-email', text: title }),
    el('span', { className: 'adm-muted', text: detail }),
    el('a', {
      className: 'btn btn-outline tap-target',
      text: action,
      attrs: { href: '#/seduh-id', 'aria-label': `${action}: ${title}` },
    }),
  ]);
}

function needsList(items, nameOf) {
  if (items.length === 0) return el('p', { className: 'adm-muted', text: NOTHING_NEEDS_YOU });
  return el(
    'ul',
    { className: 'adm-members', attrs: { role: 'list' } },
    items.map((item) => {
      if (item.kind === 'signup')
        return el('li', { className: 'adm-member' }, [
          el('a', {
            className: 'btn btn-outline tap-target',
            text: plural(item.count, 'access request'),
            attrs: { href: '#/requests' },
          }),
        ]);
      if (item.kind === 'window_ending') {
        const name = nameOf(item.orgId);
        return el('li', { className: 'adm-member' }, [
          el('span', {
            className: 'adm-member-email',
            text: `Per-event window ${closesIn(item.dueAt)}`,
          }),
          el('span', { className: 'adm-muted', text: name }),
          el('a', {
            className: 'btn btn-outline tap-target',
            text: 'View plan',
            attrs: { href: `#/plan/${item.orgId}`, 'aria-label': `View plan: ${name}` },
          }),
        ]);
      }
      if (item.kind === 'identity_candidates')
        return seduhRow(
          plural(item.count, 'possible duplicate'),
          item.strong > 0 ? `${item.strong} strong` : '',
          'Compare',
        );
      if (item.kind === 'privacy_requests')
        return seduhRow(
          plural(item.count, 'open privacy request'),
          `oldest: ${clockEnds(item.dueAt)}`,
          'Handle',
        );
      if (item.kind === 'claims')
        return seduhRow(
          `${plural(item.count, 'Seduh ID claim')} waiting for approval`,
          item.openedAt ? waitedFor(item.openedAt).replace('queued', 'requested') : '',
          'Approve',
        );
      if (item.kind === 'results_review')
        return el('li', { className: 'adm-member' }, [
          el('span', {
            className: 'adm-member-email',
            text: `${plural(item.count, 'results submission')} waiting for review`,
          }),
          el('span', {
            className: 'adm-muted',
            text: item.openedAt ? waitedFor(item.openedAt).replace('queued', 'submitted') : '',
          }),
          el('a', {
            className: 'btn btn-outline tap-target',
            text: 'Review',
            attrs: { href: '#/results-review', 'aria-label': 'Review: results submissions' },
          }),
        ]);
      if (item.kind === 'disputes')
        return seduhRow(
          `${plural(item.count, 'disputed result')} waiting for you`,
          item.openedAt ? waitedFor(item.openedAt).replace('queued', 'raised') : '',
          'Review',
        );
      return el('li', { className: 'adm-member' }, [
        el('span', {
          className: 'adm-member-email',
          text: `${plural(item.count, 'result')} waiting in the Seduh ID feed`,
        }),
        el('span', { className: 'adm-muted', text: item.openedAt ? waitedFor(item.openedAt) : '' }),
        el('a', {
          className: 'btn btn-outline tap-target',
          text: 'Open Seduh ID',
          attrs: { href: '#/seduh-id' },
        }),
      ]);
    }),
  );
}

// Events per week as a table (the text form of a chart: nothing here depends on seeing a colour).
function activityTable(rows) {
  if (rows.length === 0)
    return el('p', { className: 'adm-muted', text: 'No events in this period.' });
  const formats = [...new Set(rows.map((r) => r.format))].sort();
  const weeks = [...new Set(rows.map((r) => r.week))].sort().reverse();
  const count = (week, format) => rows.find((r) => r.week === week && r.format === format)?.n ?? 0;
  return el(
    'div',
    {
      className: 'adm-table-wrap',
      attrs: {
        tabindex: '0',
        role: 'region',
        'aria-label': 'Events run, by week (scrolls sideways)',
      },
    },
    [
      el('table', { className: 'adm-table' }, [
        el('caption', {
          className: 'sr-only',
          text: 'Events run per week, by format. Test events are not counted.',
        }),
        el('thead', {}, [
          el('tr', {}, [
            el('th', { text: 'Week starting', attrs: { scope: 'col' } }),
            ...formats.map((f) => el('th', { text: formatName(f), attrs: { scope: 'col' } })),
          ]),
        ]),
        el(
          'tbody',
          {},
          weeks.map((week) =>
            el('tr', {}, [
              el('th', { text: week, attrs: { scope: 'row' } }),
              ...formats.map((f) => el('td', { text: String(count(week, f)) })),
            ]),
          ),
        ),
      ]),
    ],
  );
}

export function mountOverviewPanel(host, ctx) {
  let disposed = false;
  let seq = 0;
  const title = el('h1', {
    text: 'The world, at a glance',
    attrs: { tabindex: '-1', 'data-heading': 'true' },
  });
  const eyebrow = el('p', { className: 'adm-eyebrow', text: dateLine() });
  const create = el(
    'a',
    { className: 'btn btn-primary tap-target', attrs: { href: '#/new-org' } },
    [
      el('span', { className: 'adm-btn-plus', text: '+', attrs: { 'aria-hidden': 'true' } }),
      document.createTextNode('New organisation'),
    ],
  );
  const review = el('a', {
    className: 'btn btn-outline tap-target',
    text: 'Review identities',
    attrs: { href: '#/seduh-id' },
  });
  const head = el('div', { className: 'adm-head' }, [
    el('div', { className: 'adm-head-title' }, [eyebrow, title]),
    el('div', { className: 'adm-head-actions' }, [review, create]),
  ]);
  const feedback = feedbackRegion();
  const status = el('div', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const body = el('div', { className: 'adm-panel-body' });
  host.replaceChildren(head, feedback, status, body);

  function retryButton() {
    const retry = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Retry',
      attrs: { type: 'button' },
    });
    retry.addEventListener('click', () => load({ focus: true }));
    return retry;
  }

  async function load({ focus = false } = {}) {
    const mine = (seq += 1);
    setFeedback(feedback, '');
    body.replaceChildren(el('p', { className: 'adm-muted', text: 'Loading the overview…' }));
    const [summaryAnswer, activityAnswer, attentionAnswer, orgsAnswer, pending] = await Promise.all(
      [
        ask(ctx, 'admin_world_summary'),
        ask(ctx, 'admin_event_activity', { p_weeks: WEEKS }),
        ask(ctx, 'admin_attention_list'),
        ask(ctx, 'admin_list_orgs'),
        ctx.pending?.(),
      ],
    );
    if (disposed || mine !== seq) return;
    const failed = [summaryAnswer, activityAnswer, attentionAnswer].find((a) => a.error);
    if (failed) {
      if (isGateRefusal(failed.error)) return;
      body.replaceChildren(retryButton());
      setFeedback(
        feedback,
        failed.error.timedOut ? SLOW_MESSAGE : describeAdminError(failed.error),
        'error',
        { focus: focus && focusAllowed(host) },
      );
      return;
    }
    const summary = readSummary(summaryAnswer.data);
    const activity = readActivity(activityAnswer.data);
    const attention = readAttention(attentionAnswer.data);
    if (!summary || !activity || !attention) {
      body.replaceChildren(retryButton());
      setFeedback(feedback, READ_FAILED, 'error', { focus: focus && focusAllowed(host) });
      return;
    }
    // names come from the list the console already reads; a list that fails leaves the name as "an organisation"
    const names = new Map(
      (Array.isArray(orgsAnswer.data) ? orgsAnswer.data : []).map((o) => [
        o.org_id,
        String(o.name ?? ''),
      ]),
    );
    const nameOf = (id) => names.get(id) || 'an organisation';
    if (Number.isInteger(pending) && pending > 0)
      attention.unshift({ kind: 'signup', count: pending });
    body.replaceChildren(
      figures(summary, attention.length),
      el('section', { className: 'adm-section', attrs: { 'aria-labelledby': 'adm-world-needs' } }, [
        el('h2', { text: 'Needs your decision', attrs: { id: 'adm-world-needs' } }),
        needsList(attention, nameOf),
      ]),
      el(
        'section',
        { className: 'adm-section', attrs: { 'aria-labelledby': 'adm-world-events' } },
        [
          el('h2', { text: 'Events run, by week', attrs: { id: 'adm-world-events' } }),
          el('p', {
            className: 'adm-muted',
            text: `Last ${WEEKS} weeks. Test events are not counted.`,
          }),
          activityTable(activity),
        ],
      ),
    );
    status.textContent = 'The overview is ready.';
  }

  load();
  return {
    unmount() {
      disposed = true;
      host.replaceChildren();
    },
  };
}
