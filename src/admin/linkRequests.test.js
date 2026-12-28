import { describe, it, expect, vi } from 'vitest';
import { mountLinkRequests, readLinkRequest } from './linkRequests.js';

const person = (id, number, handle) => ({
  id,
  number,
  handle,
  name: handle,
  organisations: ['Grey Matter'],
  entries: 2,
});
const requester = person('11111111-1111-1111-1111-111111111111', 26, 'ali');
const other = person('22222222-2222-2222-2222-222222222222', 30, 'ali2');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function mount(rows) {
  const callAdmin = vi.fn(async (name) => ({
    data: name === 'admin_link_requests' ? rows : null,
    error: null,
  }));
  const panel = mountLinkRequests({ callAdmin });
  document.body.replaceChildren(panel.element);
  await panel.load();
  const names = () => [...panel.element.querySelectorAll('button')].map((b) => b.textContent);
  return { panel, callAdmin, names };
}

describe('link and join requests', () => {
  it('refuses a row it cannot read', () => {
    expect(readLinkRequest({ id: 1, kind: 'results' })).toBeNull();
    expect(readLinkRequest({ id: 1, kind: 'odd', requester })).toBeNull();
  });

  it('shows nothing when nothing is waiting', async () => {
    const t = await mount([]);
    expect(t.panel.element.hidden).toBe(true);
  });

  it('offers only Reject when the phone number matched nothing', async () => {
    const t = await mount([{ id: 4, kind: 'results', requester, other: null }]);
    expect(t.names()).toEqual(['Reject']);
    t.panel.element.querySelector('button').click();
    await tick();
    expect(t.callAdmin).toHaveBeenCalledWith('admin_link_request_decide', {
      p_id: 4,
      p_decision: 'reject',
      p_keep: null,
    });
  });

  it('lets the admin choose which of two Seduh IDs to keep', async () => {
    const t = await mount([{ id: 5, kind: 'account', requester, other }]);
    expect(t.names()).toHaveLength(3);
    expect(t.names()[0]).toContain('@ali');
    expect(t.names()[1]).toContain('@ali2');
  });

  it('asks before joining', async () => {
    const t = await mount([{ id: 6, kind: 'results', requester, other }]);
    t.panel.element.querySelector('button').click();
    await tick();
    expect(t.callAdmin).not.toHaveBeenCalledWith('admin_link_request_decide', expect.anything());
  });
});
