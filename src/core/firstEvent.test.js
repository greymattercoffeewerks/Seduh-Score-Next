import { it, expect, vi } from 'vitest';
import { firstEvent } from './firstEvent.js';

it('derives ticks on load and persists only the personal dismissal', async () => {
  const host = document.createElement('section');
  const user = { user_metadata: {} };
  const auth = {
    getSession: async () => ({ data: { session: { user } } }),
    updateUser: vi.fn(async () => ({ error: null })),
  };
  const branding = {
    select: () => branding,
    eq: () => branding,
    maybeSingle: async () => ({ data: { logo_path: 'example', accent_hex: '#123456' } }),
  };
  const client = {
    auth,
    from: () => branding,
    storage: { from: () => ({ getPublicUrl: () => ({}) }) },
    rpc: async () => ({ data: [{}, {}] }),
  };
  await firstEvent(host, 'example', client, '#/events/new');
  expect(host.textContent).toContain('Done · Add your logo');
  expect(host.textContent).toContain('Done · Invite');
  expect(host.querySelectorAll('a')).toHaveLength(4);
  host.querySelector('button').click();
  expect(auth.updateUser).toHaveBeenCalledWith({ data: { first_event_dismissed: true } });
  user.user_metadata.first_event_dismissed = true;
  const next = document.createElement('section');
  await firstEvent(next, 'example', client, '#/events/new');
  expect(next.textContent).toBe('');
});
