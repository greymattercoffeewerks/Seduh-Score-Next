import { it, expect, vi } from 'vitest';
import { mountRequestsPanel } from './requestsPanel.js';

it('treats answers as text and locks both decisions until the write settles', async () => {
  const host = document.createElement('div');
  const row = {
    id: 'example',
    org_name: '<img src=x>',
    message: '<script>',
    created_at: new Date().toISOString(),
    status: 'pending',
    slug_wanted: 'example',
  };
  const { promise, resolve } = Promise.withResolvers();
  const callFunction = vi.fn(() => promise);
  const panel = mountRequestsPanel(host, {
    callAdmin: async () => ({ data: [row] }),
    callFunction,
  });
  await vi.waitFor(() => expect(host.querySelector('summary')).toBeTruthy());
  expect(host.querySelector('script,img')).toBeNull();
  expect(host.textContent).toContain(row.org_name);
  const [approve, reject] = host.querySelectorAll('details button');
  approve.click();
  reject.click();
  expect(callFunction).toHaveBeenCalledTimes(1);
  expect(callFunction).toHaveBeenCalledWith('org-signup', {
    id: 'example',
    action: 'approve',
    slug: 'example',
    note: '',
  });
  resolve({ error: { hint: 'signup_owner_required' } });
  await vi.waitFor(() => expect(host.textContent).toContain('Only the designated owner'));
  expect(reject.disabled).toBe(false);
  panel.unmount();
  expect(host.textContent).toBe('');
});
