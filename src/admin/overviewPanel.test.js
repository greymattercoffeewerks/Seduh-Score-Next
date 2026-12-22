import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  mountOverviewPanel,
  readSummary,
  readActivity,
  readAttention,
  closesIn,
  clockEnds,
  waitedFor,
  dateLine,
  NOTHING_NEEDS_YOU,
  READ_FAILED,
} from './overviewPanel.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ORG = '11111111-1111-4111-8111-111111111111';
const EVENT = '22222222-2222-4222-8222-222222222222';

const SUMMARY = {
  orgs: { total: 14, new_90d: 3, active_30d: 9 },
  identities: { active: 120, new_30d: 11 },
  events_running: { by_format: { cup_taster: 2, btc: 1 }, test: 1 },
  feed: { mode: 'queue', queued: 4 },
};
const ACTIVITY = [
  { week: '2026-11-23', format: 'cup_taster', n: 3 },
  { week: '2026-11-30', format: 'btc', n: 1 },
];
const SOON = new Date(Date.now() + 3 * 3600000).toISOString();
const ATTENTION = [
  { kind: 'window_ending', ref_id: EVENT, org_id: ORG, opened_at: null, due_at: SOON },
  {
    kind: 'feed_queue',
    ref_id: null,
    org_id: null,
    opened_at: '2026-11-30T00:00:00Z',
    due_at: null,
    count: 4,
  },
];
const ORGS = [{ org_id: ORG, name: 'Alpha Roasters', slug: 'alpha' }];

let host;
let callAdmin;
function mount(answers = {}) {
  const all = {
    admin_world_summary: { data: SUMMARY, error: null },
    admin_event_activity: { data: ACTIVITY, error: null },
    admin_attention_list: { data: ATTENTION, error: null },
    admin_list_orgs: { data: ORGS, error: null },
    ...answers,
  };
  callAdmin = vi.fn(async (name) => {
    if (!Object.hasOwn(all, name)) throw new Error(`unexpected call ${name}`);
    return all[name];
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  return mountOverviewPanel(host, { callAdmin });
}
const text = () => host.textContent;

beforeEach(() => {
  window.location.hash = '#/overview';
});
afterEach(() => {
  host?.remove();
});

describe('the readers refuse the wrong shape', () => {
  it('reads a summary, and null for anything that is not one', () => {
    expect(readSummary(SUMMARY).running.total).toBe(3);
    expect(readSummary(null)).toBeNull();
    expect(readSummary({ ...SUMMARY, orgs: { total: -1, new_90d: 0, active_30d: 0 } })).toBeNull();
    expect(
      readSummary({ ...SUMMARY, events_running: { by_format: { btc: 'x' }, test: 0 } }),
    ).toBeNull();
    expect(readSummary({ ...SUMMARY, feed: { mode: 4, queued: 0 } })).toBeNull();
  });
  it('reads activity rows, and null when one row is wrong', () => {
    expect(readActivity(ACTIVITY)).toHaveLength(2);
    expect(readActivity([{ week: 'not a date', format: 'btc', n: 1 }])).toBeNull();
    expect(readActivity([{ week: '2026-11-23', format: 'btc', n: 1.5 }])).toBeNull();
    expect(readActivity({})).toBeNull();
  });
  it('reads attention items, drops a kind it does not know, and refuses an id that is not one', () => {
    expect(readAttention(ATTENTION)).toHaveLength(2);
    expect(readAttention([{ kind: 'something_new' }])).toEqual([]);
    expect(
      readAttention([{ kind: 'window_ending', ref_id: 'x', org_id: ORG, due_at: SOON }]),
    ).toBeNull();
  });
});

describe('the words', () => {
  it('says how long a window has and how long the queue has waited', () => {
    const now = Date.parse('2026-12-05T00:00:00Z');
    expect(closesIn('2026-12-05T03:00:00Z', now)).toBe('closes in 3 h');
    expect(closesIn('2026-12-05T00:20:00Z', now)).toBe('closes in under an hour');
    expect(waitedFor('2026-12-02T00:00:00Z', now)).toBe('oldest queued 3 days ago');
    expect(waitedFor('2026-12-05T00:00:00Z', now)).toBe('oldest queued today');
    expect(waitedFor('garbage', now)).toBe('');
  });
  it('writes the date in Brunei time', () => {
    expect(dateLine(new Date('2026-12-05T20:00:00Z'))).toBe('Sunday 6 December 2026 · BNT');
  });
});

describe('the Seduh ID attention kinds (W8)', () => {
  const row = (kind, extra) => ({
    kind,
    ref_id: null,
    org_id: null,
    opened_at: null,
    due_at: null,
    ...extra,
  });
  it('reads counts and dates only, and refuses a count that is not a whole number', () => {
    expect(
      readAttention([
        row('identity_candidates', { count: 3, strong: 1 }),
        row('privacy_requests', { count: 2, due_at: '2026-12-30T00:00:00Z' }),
        row('disputes', { count: 1, opened_at: '2026-12-10T00:00:00Z' }),
      ]),
    ).toEqual([
      { kind: 'identity_candidates', count: 3, strong: 1 },
      { kind: 'privacy_requests', count: 2, dueAt: '2026-12-30T00:00:00Z' },
      { kind: 'disputes', count: 1, openedAt: '2026-12-10T00:00:00Z' },
    ]);
    expect(readAttention([row('identity_candidates', { count: -1, strong: 0 })])).toBeNull();
    expect(readAttention([row('privacy_requests', { count: 1, due_at: 'soon' })])).toBeNull();
    expect(readAttention([row('disputes', { count: 1.5 })])).toBeNull();
  });
  it('says when the 30-day clock ends', () => {
    const now = Date.parse('2026-12-05T00:00:00Z');
    expect(clockEnds('2026-12-30T00:00:00Z', now)).toBe('30-day clock ends in 25 days');
    expect(clockEnds('2026-12-05T00:00:00Z', now)).toBe('30-day clock ends today');
    expect(clockEnds('2026-12-01T00:00:00Z', now)).toBe('30-day clock has run out');
    // a clock that ended on an earlier Brunei day has run out; counts are Brunei calendar days (UTC+8)
    expect(clockEnds('2026-12-04T10:00:00Z', Date.parse('2026-12-05T00:00:00Z'))).toBe(
      '30-day clock has run out',
    );
    expect(clockEnds('2026-12-07T02:00:00Z', Date.parse('2026-12-04T17:00:00Z'))).toBe(
      '30-day clock ends in 2 days',
    );
  });
  it('draws a row for each with a button into the Seduh ID screen and no name', async () => {
    mount({
      admin_attention_list: {
        data: [
          row('identity_candidates', { count: 2, strong: 1 }),
          row('privacy_requests', {
            count: 1,
            due_at: new Date(Date.now() + 5 * 86400000).toISOString(),
          }),
          row('disputes', {
            count: 3,
            opened_at: new Date(Date.now() - 2 * 86400000).toISOString(),
          }),
        ],
        error: null,
      },
    });
    await flush();
    expect(text()).toContain('2 possible duplicates');
    expect(text()).toContain('1 strong');
    expect(text()).toContain('1 open privacy request');
    expect(text()).toContain('3 disputed results waiting for you');
    expect(text()).toContain('oldest raised 2 days ago');
    const links = [...host.querySelectorAll('a[href="#/seduh-id"]')].map((a) =>
      a.getAttribute('aria-label'),
    );
    expect(links).toContain('Compare: 2 possible duplicates');
    expect(links).toContain('Handle: 1 open privacy request');
    expect(links).toContain('Review: 3 disputed results waiting for you');
  });
});

describe('the results review attention kind', () => {
  const row = (extra) => ({
    kind: 'results_review',
    ref_id: null,
    org_id: null,
    opened_at: null,
    due_at: null,
    ...extra,
  });
  it('reads a count and a date, and refuses a count that is not a whole number', () => {
    expect(readAttention([row({ count: 2, opened_at: '2026-12-20T00:00:00Z' })])).toEqual([
      { kind: 'results_review', count: 2, openedAt: '2026-12-20T00:00:00Z' },
    ]);
    expect(readAttention([row({ count: -1 })])).toBeNull();
    expect(readAttention([row({ count: 1.5 })])).toBeNull();
  });
  it('draws a row with a Review button to the results review screen and no name', async () => {
    mount({
      admin_attention_list: {
        data: [row({ count: 3, opened_at: new Date(Date.now() - 2 * 86400000).toISOString() })],
        error: null,
      },
    });
    await flush();
    expect(text()).toContain('3 results submissions waiting for review');
    expect(text()).toContain('oldest submitted 2 days ago');
    const link = host.querySelector('a[href="#/results-review"]');
    expect(link.textContent).toBe('Review');
    expect(link.getAttribute('aria-label')).toBe('Review: results submissions');
  });
});

describe('the claims attention kind', () => {
  const row = (extra) => ({
    kind: 'claims',
    ref_id: null,
    org_id: null,
    opened_at: null,
    due_at: null,
    ...extra,
  });
  it('reads a count and a date, and refuses a count that is not a whole number', () => {
    expect(readAttention([row({ count: 2, opened_at: '2026-12-20T00:00:00Z' })])).toEqual([
      { kind: 'claims', count: 2, openedAt: '2026-12-20T00:00:00Z' },
    ]);
    expect(readAttention([row({ count: -1 })])).toBeNull();
  });
  it('draws a row into the Seduh ID screen with no name', async () => {
    mount({
      admin_attention_list: {
        data: [row({ count: 2, opened_at: new Date(Date.now() - 86400000).toISOString() })],
        error: null,
      },
    });
    await flush();
    expect(text()).toContain('2 Seduh ID claims waiting for approval');
    expect(text()).toContain('oldest requested 1 day ago');
    const labels = [...host.querySelectorAll('a[href="#/seduh-id"]')].map((a) =>
      a.getAttribute('aria-label'),
    );
    expect(labels).toContain('Approve: 2 Seduh ID claims waiting for approval');
  });
});

describe('the screen', () => {
  it('draws the four figures, what needs a decision (with the organisation named), and the weeks', async () => {
    mount();
    await flush();
    expect(host.querySelector('h1').textContent).toBe('The world, at a glance');
    expect(text()).toContain('Organisations');
    expect(text()).toContain('+3 in 90 days · 9 with a recent event');
    expect(text()).toContain('2 Cup Taster · 1 BTC · 1 test');
    expect(text()).toContain('Per-event window closes in 3 h');
    expect(text()).toContain('Alpha Roasters');
    expect(host.querySelector(`a[href="#/plan/${ORG}"]`).getAttribute('aria-label')).toBe(
      'View plan: Alpha Roasters',
    );
    expect(text()).toContain('4 results waiting in the Seduh ID feed');
    expect(host.querySelector('a[href="#/seduh-id"]')).not.toBeNull();
    expect(host.querySelector('a[href="#/new-org"]')).not.toBeNull();
    expect(host.querySelector('table caption').textContent).toContain(
      'Test events are not counted',
    );
    expect(host.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(callAdmin.mock.calls.map(([n]) => n).sort()).toEqual([
      'admin_attention_list',
      'admin_event_activity',
      'admin_list_orgs',
      'admin_world_summary',
    ]);
  });
  it('has a page head with the date, a Review identities link and a New organisation link', async () => {
    mount();
    await flush();
    const head = host.querySelector('.adm-head');
    expect(head).not.toBeNull();
    expect(head.querySelector('.adm-eyebrow').textContent).toContain('BNT');
    expect(head.querySelector('h1').textContent).toBe('The world, at a glance');
    const review = head.querySelector('a[href="#/seduh-id"]');
    expect(review.textContent).toBe('Review identities');
    const create = head.querySelector('a[href="#/new-org"]');
    expect(create.textContent).toContain('New organisation');
    expect(create.querySelector('[aria-hidden="true"]')).not.toBeNull();
  });
  it('says so when nothing needs the operator', async () => {
    mount({ admin_attention_list: { data: [], error: null } });
    await flush();
    expect(text()).toContain(NOTHING_NEEDS_YOU);
  });
  it('still draws everything when the organisation list fails (the name falls back)', async () => {
    mount({ admin_list_orgs: { data: null, error: { hint: 'boom' } } });
    await flush();
    expect(text()).toContain('Per-event window closes in 3 h');
    expect(text()).toContain('an organisation');
  });
  it('draws nothing half-way when an answer has the wrong shape, and offers Retry', async () => {
    mount({ admin_world_summary: { data: { orgs: 1 }, error: null } });
    await flush();
    expect(text()).toContain(READ_FAILED);
    expect(host.querySelector('dl')).toBeNull();
    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Retry');
    expect(retry).toBeTruthy();
  });
  it('draws no message for a gate refusal (the console is re-checking access)', async () => {
    mount({ admin_world_summary: { data: null, error: { hint: 'admin_mfa_required' } } });
    await flush();
    expect(text()).not.toContain(READ_FAILED);
    expect(host.querySelector('.form-field-error, [data-tone="error"]')).toBeNull();
  });
  it('draws no names beyond the organisation, no phone and no email', async () => {
    mount();
    await flush();
    expect(text()).not.toMatch(/\+673|@/);
  });
  it('unmount empties the host and a late answer draws nothing', async () => {
    const handle = mount();
    handle.unmount();
    await flush();
    expect(host.textContent).toBe('');
  });
});
