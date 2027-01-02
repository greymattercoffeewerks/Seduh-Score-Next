import { it, expect, vi } from 'vitest';
import { suggestSlug, nextPath, finish } from './startFlow.js';

it('suggests a web address the database will accept, or none', () => {
  expect(suggestSlug('Brew Club')).toBe('brew-club');
  expect(suggestSlug('  Café  Kopi & Co. ')).toBe('cafe-kopi-co');
  expect(suggestSlug('Ab')).toBe('');
  expect(suggestSlug('日本語')).toBe('');
  const long = suggestSlug('a'.repeat(39) + ' b' + ' c'.repeat(10));
  expect(long.length).toBeLessThanOrEqual(40);
  expect(long).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
});
it('only ever goes to one of two fixed places, whatever the address bar says', () => {
  expect(nextPath('sessions')).toBe('/sessions-live/#/host');
  for (const from of [null, '', 'Sessions', 'https://evil.test', '//evil.test', '/admin/'])
    expect(nextPath(from)).toBe('/app/');
});
it('signs the person in with the one-time token, and says where to go', async () => {
  const verifyOtp = vi.fn().mockResolvedValue({ error: null });
  const result = await finish(
    { auth: { verifyOtp } },
    { mode: 'instant', slug: 'a-b', tokenHash: 'h' },
    'sessions',
  );
  expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'h', type: 'magiclink' });
  expect(result).toEqual({ kind: 'signedIn', path: '/sessions-live/#/host' });
});
it('offers the emailed code when the token is missing, refused or throws', async () => {
  const refused = { auth: { verifyOtp: vi.fn().mockResolvedValue({ error: { message: 'x' } }) } };
  const thrown = { auth: { verifyOtp: vi.fn().mockRejectedValue(new Error('offline')) } };
  expect(await finish(refused, { mode: 'instant', slug: 's', tokenHash: 'h' })).toEqual({
    kind: 'ready',
    slug: 's',
  });
  expect(await finish(thrown, { mode: 'instant', slug: 's', tokenHash: 'h' })).toEqual({
    kind: 'ready',
    slug: 's',
  });
  const none = { auth: { verifyOtp: vi.fn() } };
  expect(await finish(none, { mode: 'instant', slug: 's', tokenHash: null })).toEqual({
    kind: 'ready',
    slug: 's',
  });
  expect(none.auth.verifyOtp).not.toHaveBeenCalled();
});
it('tells a queued request apart, and never tries to sign in', async () => {
  const verifyOtp = vi.fn();
  expect(await finish({ auth: { verifyOtp } }, { mode: 'queued', sent: false })).toEqual({
    kind: 'queued',
    sent: false,
  });
  expect(verifyOtp).not.toHaveBeenCalled();
});
