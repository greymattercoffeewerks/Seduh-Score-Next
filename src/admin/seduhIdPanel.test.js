import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  mountSeduhIdPanel,
  readCounts,
  COUNT_KEYS,
  READ_FAILED,
  EXPLANATION,
  NO_IDENTITIES,
  sourceLine,
  summaryCards,
} from './seduhIdPanel.js';
import { readSignups, SIGNUP_KEYS } from './seduhIdData.js';
import { PANELS } from './panels.js';
import { ADMIN_ERROR_COPY, GENERIC_ERROR } from './adminErrors.js';
import { SLOW_MESSAGE } from './gate.js';
import { flush } from './consoleHarness.js';

vi.mock('../core/feedback.js', () => ({ confirmDialog: vi.fn(async () => true) }));

const COUNTS = Object.freeze({
  identities_total: 17,
  identities_active: 15,
  identities_opted_out: 1,
  identities_merged: 1,
  identities_from_roster: 4,
  identities_from_archive: 13,
  identities_orphan: 2,
  people_total: 40,
  people_linked: 31,
  people_blocked: 3,
  feed_queued: 0,
  feed_processed: 7,
  feed_rejected: 1,
  feed_undone: 2,
});
const ok = (data) => ({ data, error: null });
const NO_ITEMS = Object.freeze({
  candidates: 0,
  candidates_strong: 0,
  requests_open: 0,
  oldest_days_left: null,
  disputes_pending: 0,
  multi_org: 0,
});
const refused = (hint, extra = {}) => ({ data: null, error: { hint, ...extra } });

let host;
let handle;
function mount(answer, { onGateRefused = vi.fn(), queue = ok([]) } = {}) {
  const callAdmin = vi.fn(async (name, args) => {
    if (name === 'admin_seduh_feed_queue') return typeof queue === 'function' ? queue(args) : queue;
    // the open items (seduhIdItems.test.js covers them): none here
    if (name === 'admin_identity_queue_counts') return ok([NO_ITEMS]);
    if (name !== 'admin_seduh_id_counts') return ok([]);
    return typeof answer === 'function' ? answer(args, name) : answer;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  handle = mountSeduhIdPanel(host, { callAdmin, onGateRefused });
  return { callAdmin, onGateRefused };
}
const countsCalls = (callAdmin) =>
  callAdmin.mock.calls.filter(([name]) => name === 'admin_seduh_id_counts').length;
const text = () => host.textContent;
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const value = (label) =>
  [...host.querySelectorAll('.adm-fact')]
    .find((f) => f.querySelector('dt').textContent === label)
    ?.querySelector('dd').textContent;

afterEach(() => {
  handle?.unmount();
  host?.remove();
  handle = host = undefined;
});

describe('readCounts', () => {
  it('accepts exactly one row of fourteen whole non-negative numbers', () => {
    expect(readCounts([COUNTS])).toEqual(COUNTS);
    expect(readCounts([{ ...COUNTS, extra_name: 'Ana' }])).toEqual(COUNTS); // an extra key is never drawn
  });

  it.each([
    ['null', null],
    ['an object, not a list', COUNTS],
    ['an empty list', []],
    ['two rows', [COUNTS, COUNTS]],
    ['a string in a figure', [{ ...COUNTS, people_total: '40' }]],
    ['a negative figure', [{ ...COUNTS, people_total: -1 }]],
    ['a fraction', [{ ...COUNTS, people_total: 1.5 }]],
    ['a null figure', [{ ...COUNTS, identities_orphan: null }]],
    ['a missing figure', [Object.fromEntries(Object.entries(COUNTS).slice(1))]],
  ])('refuses %s', (_, data) => {
    expect(readCounts(data)).toBeNull();
  });

  it('knows exactly the fourteen documented figures', () => {
    expect(COUNT_KEYS.slice().sort()).toEqual(Object.keys(COUNTS).sort());
  });
});

const SIGNUPS = Object.freeze({
  identities_active: 37,
  accounts_open: 13,
  accounts_organiser_link: 12,
  accounts_self_signup: 1,
  joined_today: 1,
  joined_7_days: 4,
  identities_self_signup: 1,
});

describe('where the Seduh IDs came from', () => {
  it('names open sign-ups, and never says all came from rosters or results when some did not', () => {
    const counts = {
      ...COUNTS,
      identities_total: 37,
      identities_from_roster: 0,
      identities_from_archive: 36,
    };
    expect(sourceLine(counts, 1)).toBe('36 from published results, 1 signed up themselves.');
    expect(sourceLine(counts, 1)).not.toMatch(/^All /);
    // without the sign-up read, what the two sources leave over is the sign-ups
    expect(sourceLine(counts)).toBe('36 from published results, 1 signed up themselves.');
    expect(
      sourceLine(
        { ...COUNTS, identities_total: 5, identities_from_roster: 5, identities_from_archive: 0 },
        0,
      ),
    ).toBe('5 from organiser rosters.');
  });

  it('does not count a sign-up as an identity with no linked person', () => {
    const counts = {
      ...COUNTS,
      identities_total: 37,
      identities_active: 37,
      identities_orphan: 1,
      multi_org: 0,
    };
    const withSignup = summaryCards(counts, 0, SIGNUPS).textContent;
    expect(withSignup).not.toContain('no linked person');
    const without = summaryCards(counts, 0, null).textContent;
    expect(without).toContain('1 with no linked person');
  });
});

describe('the sign-up figures', () => {
  it('are seven whole non-negative numbers or nothing', () => {
    expect(readSignups([SIGNUPS])).toEqual(SIGNUPS);
    expect(readSignups([])).toBeNull();
    expect(readSignups([{ ...SIGNUPS, accounts_open: -1 }])).toBeNull();
    expect(readSignups([{ ...SIGNUPS, joined_today: 1.5 }])).toBeNull();
    for (const key of SIGNUP_KEYS) {
      const rest = { ...SIGNUPS };
      delete rest[key];
      expect(readSignups([rest])).toBeNull();
    }
  });

  it('draw a card: how many have a page of all active Seduh IDs, by how they started', async () => {
    const callAdmin = vi.fn(async (name) =>
      name === 'admin_seduh_signups'
        ? ok([SIGNUPS])
        : name === 'admin_seduh_id_counts'
          ? ok([COUNTS])
          : name === 'admin_identity_queue_counts'
            ? ok([NO_ITEMS])
            : ok([]),
    );
    host = document.createElement('div');
    document.body.appendChild(host);
    handle = mountSeduhIdPanel(host, { callAdmin, onGateRefused: vi.fn() });
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_signups', {});
    expect(text()).toContain('Have a Seduh ID page');
    expect(text()).toContain('13of 37 active Seduh IDs');
    expect(text()).toContain('12 through an organiser’s claim link, 1 signed up themselves.');
    expect(text()).toContain('1 joined today, 4 in the last 7 days.');
  });

  it('leave the card out, and keep the rest, when they cannot be read', async () => {
    const callAdmin = vi.fn(async (name) =>
      name === 'admin_seduh_signups'
        ? { data: null, error: { hint: 'nope' } }
        : name === 'admin_seduh_id_counts'
          ? ok([COUNTS])
          : name === 'admin_identity_queue_counts'
            ? ok([NO_ITEMS])
            : ok([]),
    );
    host = document.createElement('div');
    document.body.appendChild(host);
    handle = mountSeduhIdPanel(host, { callAdmin, onGateRefused: vi.fn() });
    await flush();
    expect(text()).not.toContain('Have a Seduh ID page');
    expect(text()).toContain('Organisers’ people');
  });
});

describe('the Seduh ID panel', () => {
  it('is registered as a console panel', () => {
    const entry = PANELS.find((p) => p.id === 'seduh-id');
    expect(entry).toMatchObject({ label: 'Seduh ID', route: 'seduh-id', mount: mountSeduhIdPanel });
  });

  it('asks the one counts function, with no argument, and draws the numbers in words', async () => {
    const { callAdmin } = mount(ok([COUNTS]));
    expect(text()).toContain('Loading…');
    await flush();
    expect(countsCalls(callAdmin)).toBe(1);
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_id_counts', {});
    expect(host.querySelector('h1').textContent).toBe('Seduh ID');
    expect(text()).toContain(EXPLANATION);
    expect(value('Identities in total')).toBe('17');
    expect(value('Active')).toBe('15');
    expect(value('Opted out (name removed)')).toBe('1');
    expect(value('Merged into another identity')).toBe('1');
    expect(value('From organiser rosters')).toBe('4');
    expect(value('From published results (archive)')).toBe('13');
    expect(value('Identities with no linked person')).toBe('2');
    expect(value('People in all organisations')).toBe('40');
    expect(value('Linked to an identity')).toBe('31');
    expect(value('Not linked')).toBe('9');
    expect(value('Blocked from linking by the owner')).toBe('3');
    expect(value('Waiting for the owner to review')).toBe('0');
    expect(value('Reviewed and run')).toBe('7');
    expect(value('Declined by the owner')).toBe('1');
    expect(value('Undone after a run')).toBe('2');
    expect(text()).not.toContain('Loading…');
  });

  it('says in one line who is named, that phone numbers never show, and that changes are audited', () => {
    expect(EXPLANATION).toMatch(/only for people with an open item/i);
    expect(EXPLANATION).toMatch(/never a phone number/i);
    expect(EXPLANATION).toMatch(/every change here is logged/i);
  });

  it('with no open item it says nothing needs you, with no empty sections and no badge-like rows', async () => {
    mount(ok([COUNTS]));
    await flush();
    expect([...host.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Refresh',
      'Record a privacy request',
    ]);
    expect(host.querySelectorAll('.adm-need')).toHaveLength(0);
    expect(host.querySelector('#adm-requests-heading')).toBeNull();
    expect(host.querySelector('#adm-disputes-heading')).toBeNull();
    expect(host.querySelector('#adm-merge-heading')).toBeNull();
    expect(text()).toContain('Nothing needs you today');
    expect(text()).not.toContain('People with something open');
    expect(host.querySelectorAll('a')).toHaveLength(0);
  });

  it('an empty directory says so instead of a wall of zeros, and still shows the people figures', async () => {
    mount(
      ok([
        {
          ...COUNTS,
          identities_total: 0,
          identities_active: 0,
          identities_opted_out: 0,
          identities_merged: 0,
          identities_from_roster: 0,
          identities_from_archive: 0,
          identities_orphan: 0,
          people_linked: 0,
          people_blocked: 0,
        },
      ]),
    );
    await flush();
    expect(text()).toContain(NO_IDENTITIES);
    expect(value('Identities in total')).toBeUndefined();
    expect(value('People in all organisations')).toBe('40');
    expect(value('Not linked')).toBe('40');
  });

  it('never draws a figure that is not one of the fourteen, even if the function started returning one', async () => {
    mount(ok([{ ...COUNTS, display_name: 'Ana Secret', phone: '+6737000000', org_id: 'x' }]));
    await flush();
    expect(text()).not.toMatch(/Ana Secret|\+6737000000/);
  });

  it('a malformed answer draws none of the figures, never half, and offers Retry', async () => {
    mount(ok([{ ...COUNTS, people_total: 'many' }]));
    await flush();
    expect(host.querySelector('[role="status"][data-tone="error"]').textContent).toBe(READ_FAILED);
    expect(host.querySelectorAll('dl')).toHaveLength(0);
    expect(button('Retry')).toBeTruthy();
    expect(document.activeElement).toBe(button('Retry'));
  });

  it('translates a refusal by its hint, never by its text, and Retry loads again', async () => {
    let calls = 0;
    mount(() => {
      calls += 1;
      return calls === 1
        ? refused('org_not_found', { message: 'RAW DATABASE TEXT', details: 'secret' })
        : ok([COUNTS]);
    });
    await flush();
    const message = host.querySelector('[data-tone="error"]').textContent;
    expect(message).toBe(ADMIN_ERROR_COPY.org_not_found);
    expect(text()).not.toMatch(/RAW DATABASE TEXT|secret/);
    button('Retry').click();
    await flush();
    expect(value('Identities in total')).toBe('17');
    expect(host.querySelector('[data-tone="error"]')).toBeNull();
    expect(button('Retry')).toBeUndefined();
  });

  it('an unknown or missing hint is the generic sentence, and a timeout is the slow sentence', async () => {
    mount(refused('something_new', { message: 'boom' }));
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toBe(GENERIC_ERROR);
    handle.unmount();
    host.remove();
    mount(refused(undefined, { timedOut: true }));
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toBe(SLOW_MESSAGE);
  });

  it('a call that throws is an error line, not a crash', async () => {
    mount(() => {
      throw new Error('network down: secret');
    });
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toBe(GENERIC_ERROR);
    expect(text()).not.toContain('secret');
  });

  it('a gate refusal draws nothing of its own (the console re-checks access and replaces the panel)', async () => {
    mount(refused('admin_mfa_required'));
    await flush();
    expect(host.children).toHaveLength(0);
  });

  it('Refresh asks again, shows the new figures and keeps focus on itself', async () => {
    let calls = 0;
    const { callAdmin } = mount(() => {
      calls += 1;
      return ok([{ ...COUNTS, identities_total: calls === 1 ? 17 : 18 }]);
    });
    await flush();
    expect(value('Identities in total')).toBe('17');
    button('Refresh').click();
    await flush();
    expect(countsCalls(callAdmin)).toBe(2);
    expect(value('Identities in total')).toBe('18');
    expect(document.activeElement).toBe(button('Refresh'));
  });

  it('a failed refresh keeps no stale claim: the error shows with a Retry', async () => {
    let calls = 0;
    mount(() => {
      calls += 1;
      return calls === 1 ? ok([COUNTS]) : refused('boom');
    });
    await flush();
    button('Refresh').click();
    await flush();
    expect(host.querySelector('[data-tone="error"]')).not.toBeNull();
    expect(button('Retry')).toBeTruthy();
    // the figures from the earlier load are not left beside the error
    expect(host.querySelectorAll('dl')).toHaveLength(0);
  });

  it('after Retry succeeds on a first-load failure, focus lands on Refresh, not on the page body', async () => {
    let calls = 0;
    mount(() => {
      calls += 1;
      return calls === 1 ? refused('boom') : ok([COUNTS]);
    });
    await flush();
    button('Retry').click();
    await flush();
    expect(document.activeElement).toBe(button('Refresh'));
  });

  it('a second press while loading does not send a second request', async () => {
    let release;
    const { callAdmin } = mount(
      () =>
        new Promise((resolve) => {
          release = () => resolve(ok([COUNTS]));
        }),
    );
    await flush();
    expect(countsCalls(callAdmin)).toBe(1);
    release();
    await flush();
    const refresh = button('Refresh');
    refresh.click();
    // a press that reaches the handler while loading (a disabled button would swallow a real click)
    refresh.dispatchEvent(new Event('click'));
    await flush();
    expect(countsCalls(callAdmin)).toBe(2);
    release();
  });

  it('a change made while a read is running is read again afterwards, not reported as unread', async () => {
    let release;
    let first = true;
    const { callAdmin } = mount(() => {
      if (first) {
        first = false;
        return ok([COUNTS]);
      }
      return new Promise((resolve) => (release = () => resolve(ok([COUNTS]))));
    });
    await flush();
    button('Refresh').click();
    await flush();
    const before = countsCalls(callAdmin);
    button('Record a privacy request').click();
    host.querySelector('#adm-record-kind').value = 'erasure';
    host.querySelector('#adm-record-number').value = '12';
    host.querySelector('#adm-record-received').value = '2026-12-01';
    button('Record request').click();
    await flush();
    release(); // the read that was already running
    await flush();
    release(); // the one queued behind it, which sees the change
    await flush();
    expect(countsCalls(callAdmin)).toBe(before + 1);
    expect(text()).toContain('Request recorded.');
    expect(text()).not.toContain('could not be read again');
  });

  it('a failed refresh leaves no all-clear card, no figure and no old podium line beside the error', async () => {
    let calls = 0;
    mount(() => {
      calls += 1;
      return calls === 2 ? refused('boom') : ok([COUNTS]);
    });
    await flush();
    button('Refresh').click();
    await flush();
    expect(text()).not.toContain('Nothing needs you');
    expect(text()).not.toContain('7 approved');
    expect(host.querySelector('.adm-stats')).toBeNull();
    for (const fold of host.querySelectorAll('.adm-fold')) {
      // the queue has its own read, so its fold stays; the counts fold does not
      expect(fold.hidden).toBe(fold.textContent.startsWith('All counts'));
    }
    button('Retry').click();
    await flush();
    expect(text()).toContain('Nothing needs you today');
    expect(text()).toContain('7 approved');
  });

  it('a queue that cannot be read is shown in an open fold', async () => {
    mount(ok([COUNTS]), { queue: refused('boom') });
    await flush();
    const fold = host.querySelector('#adm-feed-queue-heading').closest('details');
    expect(fold.open).toBe(true);
    expect(fold.hidden).toBe(false);
  });

  it('rejecting a podium reads the numbers again', async () => {
    let rows = [
      {
        result_id: 'r1',
        org_name: 'Alpha',
        event_name: 'Open',
        podium: [],
        console_actions: false,
      },
    ];
    let reads = 0;
    const { callAdmin } = mount(
      () => {
        reads += 1;
        return ok([{ ...COUNTS, feed_queued: reads === 1 ? 1 : 0 }]);
      },
      { queue: () => ok(rows) },
    );
    await flush();
    expect(text()).toContain('1 waiting');
    rows = [];
    button('Reject').click();
    await flush();
    expect(countsCalls(callAdmin)).toBe(2);
    expect(text()).toContain('none waiting');
    expect(text()).toContain('Podium rejected.');
  });

  it('leads with podiums waiting, and Review opens the queue', async () => {
    mount(ok([{ ...COUNTS, feed_queued: 2 }]));
    await flush();
    expect(text()).toContain('2 things need your decision');
    expect(text()).toContain('Published podiums: 7 approved, 2 waiting');
    button('Review').click();
    expect(document.activeElement.textContent).toBe('Waiting for review');
    expect(document.activeElement.closest('details').open).toBe(true);
  });

  it('draws text only: a markup-looking figure is refused, and never becomes an element', async () => {
    mount(ok([{ ...COUNTS, people_total: '<img src=x onerror=alert(1)>' }]));
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toBe(READ_FAILED);
    expect(host.querySelectorAll('img, script, svg')).toHaveLength(0);
  });
});
