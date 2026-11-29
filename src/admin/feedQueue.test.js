// The Seduh ID queue on the admin screen: names and places drawn from the function's answer, Reject after a confirmation,
// Approve only while the owner's switch is on, and a gate refusal drawing nothing of its own.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const confirmDialog = vi.hoisted(() => vi.fn());
vi.mock('../core/feedback.js', async (orig) => ({ ...(await orig()), confirmDialog }));

import {
  readPreview,
  mountFeedQueue,
  readQueue,
  QUEUE_EMPTY,
  QUEUE_READ_FAILED,
} from './feedQueue.js';
import { flush } from './consoleHarness.js';

const ROW = {
  result_id: '11111111-1111-4111-8111-111111111111',
  org_name: 'BSRC',
  event_name: 'Latte Art Throwdown Vol 3',
  event_date: '2026-11-27',
  enqueued_at: '2026-11-27T15:00:00Z',
  podium: [
    { position: 1, name: 'Ana Putri' },
    { position: 2, name: 'Budi Hassan' },
  ],
  console_actions: false,
};
const ok = (data) => ({ data, error: null });
const refused = (hint) => ({ data: null, error: { hint } });

let queue;
let host;
function mount(answers) {
  const callAdmin = vi.fn(async (name) => {
    const next = answers[name];
    return typeof next === 'function' ? next() : next;
  });
  queue = mountFeedQueue({ callAdmin });
  host = document.createElement('div');
  host.appendChild(queue.element);
  document.body.appendChild(host);
  return callAdmin;
}
const button = (label) => [...host.querySelectorAll('button')].find((b) => b.textContent === label);

beforeEach(() => confirmDialog.mockReset());
afterEach(() => {
  queue?.unmount();
  host?.remove();
});

describe('readQueue', () => {
  it('accepts rows of places and names, and refuses anything else whole', () => {
    expect(readQueue([ROW])).toHaveLength(1);
    expect(readQueue([])).toEqual([]);
    expect(readQueue(null)).toBeNull();
    expect(readQueue([{ ...ROW, podium: 'x' }])).toBeNull();
    expect(readQueue([{ ...ROW, podium: [{ position: 'one', name: 'A' }] }])).toBeNull();
  });
  it('keeps only names and places: a phone or cafe in the answer is never carried', () => {
    const rows = readQueue([
      { ...ROW, podium: [{ position: 1, name: 'Ana Putri', phone: '+6737000000', cafe: 'X' }] },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/6737000000|"cafe"/);
  });
});

describe('the queue section', () => {
  it('draws the event, the organisation and the names in order, with a Reject button and no Approve', async () => {
    const callAdmin = mount({ admin_seduh_feed_queue: ok([ROW]) });
    await queue.load();
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_feed_queue', {});
    expect(host.textContent).toContain('Latte Art Throwdown Vol 3');
    expect(host.textContent).toContain('BSRC');
    const names = [...host.querySelectorAll('.adm-feed-podium li')].map((li) => li.textContent);
    expect(names).toEqual(['Ana Putri', 'Budi Hassan']);
    expect(button('Reject')).toBeTruthy();
    expect([...host.querySelectorAll('button')].some((b) => /approve/i.test(b.textContent))).toBe(
      false,
    );
  });

  it('says so when nothing waits', async () => {
    mount({ admin_seduh_feed_queue: ok([]) });
    await queue.load();
    expect(host.textContent).toContain(QUEUE_EMPTY);
  });

  it('an answer that is not the documented shape draws none of it', async () => {
    mount({ admin_seduh_feed_queue: ok([{ result_id: 5 }]) });
    expect(await queue.load()).toBe('failed');
    expect(host.textContent).toContain(QUEUE_READ_FAILED);
    expect(host.querySelector('.adm-feed-list')).toBeNull();
  });

  it('a gate refusal draws nothing of its own and says so to the caller', async () => {
    mount({ admin_seduh_feed_queue: refused('admin_mfa_required') });
    expect(await queue.load()).toBe('gate');
    expect(host.querySelector('[data-tone="error"]')).toBeNull();
  });

  it('Reject asks first, sends only the result id, then draws the queue again', async () => {
    confirmDialog.mockResolvedValue(true);
    let rows = [ROW];
    const callAdmin = mount({
      admin_seduh_feed_queue: () => ok(rows),
      admin_seduh_feed_reject: () => {
        rows = [];
        return ok(null);
      },
    });
    await queue.load();
    button('Reject').click();
    await flush();
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_feed_reject', {
      p_result_id: ROW.result_id,
    });
    expect(host.textContent).toContain(QUEUE_EMPTY);
    expect(host.textContent).toContain('Podium rejected.');
  });

  it('draws the stored place of each name, not its position in the list', async () => {
    mount({
      admin_seduh_feed_queue: ok([{ ...ROW, podium: [{ position: 2, name: 'Budi Hassan' }] }]),
    });
    await queue.load();
    const li = host.querySelector('.adm-feed-podium li');
    expect(li.getAttribute('value')).toBe('2');
  });

  it('after a successful Reject, focus moves to the section heading, not to the page body', async () => {
    confirmDialog.mockResolvedValue(true);
    let rows = [ROW];
    mount({
      admin_seduh_feed_queue: () => ok(rows),
      admin_seduh_feed_reject: () => {
        rows = [];
        return ok(null);
      },
    });
    await queue.load();
    button('Reject').click();
    await flush();
    expect(document.activeElement).toBe(host.querySelector('#adm-feed-queue-heading'));
  });

  it('cancelling the confirmation rejects nothing', async () => {
    confirmDialog.mockResolvedValue(false);
    const callAdmin = mount({ admin_seduh_feed_queue: ok([ROW]) });
    await queue.load();
    button('Reject').click();
    await flush();
    expect(callAdmin.mock.calls.some(([name]) => name === 'admin_seduh_feed_reject')).toBe(false);
    expect(host.textContent).toContain('Ana Putri');
  });

  it('a refusal from Reject is worded from its hint and the row stays', async () => {
    confirmDialog.mockResolvedValue(true);
    mount({
      admin_seduh_feed_queue: ok([ROW]),
      admin_seduh_feed_reject: refused('feed_not_queued'),
    });
    await queue.load();
    button('Reject').click();
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toBe(
      'That podium is no longer waiting. Refresh the list.',
    );
    expect(host.textContent).toContain('Ana Putri');
  });
});

describe('Approve', () => {
  const PREVIEW = {
    to_create: 2,
    to_link: 3,
    reused: 1,
    already_linked: 0,
    skipped: 1,
    console_actions: true,
  };
  const ON = { ...ROW, console_actions: true };
  const client = {
    auth: { getSession: async () => ({ data: { session: { access_token: 'tok-abc' } } }) },
  };
  function mountOn(answers, extra = {}) {
    const callAdmin = vi.fn(async (name) => {
      const next = answers[name];
      return typeof next === 'function' ? next() : next;
    });
    queue = mountFeedQueue({ callAdmin, client, ...extra });
    host = document.createElement('div');
    host.appendChild(queue.element);
    document.body.appendChild(host);
    return callAdmin;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('is not drawn while the owner switch is off', async () => {
    mount({ admin_seduh_feed_queue: ok([ROW]) });
    await queue.load();
    expect(button('Approve')).toBeUndefined();
  });

  it('previews, asks with the names and counts, then posts the same two numbers to the Worker route', async () => {
    confirmDialog.mockResolvedValue(true);
    let rows = [ON];
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ identities_created: 2, people_linked: 3 }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const callAdmin = mountOn({
      admin_seduh_feed_queue: () => ok(rows),
      admin_seduh_feed_preview: ok([PREVIEW]),
    });
    await queue.load();
    rows = [];
    button('Approve').click();
    await flush();
    expect(callAdmin).toHaveBeenCalledWith('admin_seduh_feed_preview', {
      p_result_id: ROW.result_id,
    });
    const asked = confirmDialog.mock.calls[0][0];
    expect(asked.body).toContain('Ana Putri');
    expect(asked.body).toContain('Latte Art Throwdown Vol 3');
    expect(asked.body).toContain('2 new Seduh IDs will be created');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/admin/api/seduh-feed-approve');
    expect(init.headers.Authorization).toBe('Bearer tok-abc');
    expect(JSON.parse(init.body)).toEqual({
      result_id: ROW.result_id,
      expect_create: 2,
      expect_link: 3,
    });
    expect(callAdmin).not.toHaveBeenCalledWith('admin_seduh_feed_approve', expect.anything());
    expect(host.textContent).toContain('Podium approved: 2 Seduh IDs created, 3 people linked.');
  });

  it('declining the confirmation sends nothing', async () => {
    confirmDialog.mockResolvedValue(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mountOn({ admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) });
    await queue.load();
    button('Approve').click();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a Cloudflare login page instead of JSON reads as "sign in again", not as success', async () => {
    confirmDialog.mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 403 })),
    );
    mountOn({ admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) });
    await queue.load();
    button('Approve').click();
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toContain(
      'Cloudflare sign-in ended',
    );
  });

  it('a refused plan check says nothing was done', async () => {
    confirmDialog.mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ hint: 'feed_plan_changed' }), { status: 422 }),
      ),
    );
    mountOn({ admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) });
    await queue.load();
    button('Approve').click();
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toContain('Nothing was done');
  });

  it('a call that never answered is not reported as failed or done', async () => {
    confirmDialog.mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('network');
      }),
    );
    mountOn({ admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) });
    await queue.load();
    button('Approve').click();
    await flush();
    expect(host.querySelector('[data-tone="error"]').textContent).toContain(
      'may or may not have gone through',
    );
  });

  it('a gateway failure with no hint is reported as maybe done, never as nothing changed', async () => {
    confirmDialog.mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 502 })),
    );
    mountOn({ admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) });
    await queue.load();
    button('Approve').click();
    await flush();
    const text = host.querySelector('[data-tone="error"]').textContent;
    expect(text).toContain('may or may not have gone through');
    expect(text).not.toContain('Nothing was changed');
    expect(button('Approve').disabled).toBe(false);
  });

  it('a preview that fails sends nothing and frees the button', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mountOn({
      admin_seduh_feed_queue: ok([ON]),
      admin_seduh_feed_preview: ok([{ to_create: 'x' }]),
    });
    await queue.load();
    button('Approve').click();
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(button('Approve').disabled).toBe(false);
  });

  it('a Worker answer that the second factor is stale hands back to the gate check', async () => {
    confirmDialog.mockResolvedValue(true);
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ hint: 'admin_mfa_required' }), { status: 403 }),
      ),
    );
    const onGateRefused = vi.fn();
    mountOn(
      { admin_seduh_feed_queue: ok([ON]), admin_seduh_feed_preview: ok([PREVIEW]) },
      { onGateRefused },
    );
    await queue.load();
    button('Approve').click();
    await flush();
    expect(onGateRefused).toHaveBeenCalled();
  });

  it('readPreview refuses anything but five whole counts', () => {
    expect(readPreview([PREVIEW])).toEqual({
      to_create: 2,
      to_link: 3,
      reused: 1,
      already_linked: 0,
      skipped: 1,
    });
    expect(readPreview([{ ...PREVIEW, to_create: -1 }])).toBeNull();
    expect(readPreview([{ ...PREVIEW, to_link: '3' }])).toBeNull();
    expect(readPreview(null)).toBeNull();
  });
});
