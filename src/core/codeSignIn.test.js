import { describe, it, expect, vi } from 'vitest';
import { requestLoginCode, verifyLoginCode, CODE_PATTERN } from './codeSignIn.js';

const client = (auth) => ({ auth });

describe('requestLoginCode', () => {
  it('asks for a code for an EXISTING login only', async () => {
    const signInWithOtp = vi.fn().mockResolvedValue({ error: null });
    expect(await requestLoginCode(client({ signInWithOtp }), 'a@b.test')).toEqual({ ok: true });
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'a@b.test',
      options: { shouldCreateUser: false },
    });
  });
  it('answers the same for an address the server refused, so it cannot be used to find logins', async () => {
    const refused = vi
      .fn()
      .mockResolvedValue({ error: { status: 422, message: 'Signups not allowed' } });
    expect(await requestLoginCode(client({ signInWithOtp: refused }), 'nobody@b.test')).toEqual({
      ok: true,
    });
  });
  it('says so when the server is rate limiting, instead of claiming a code was sent', async () => {
    const limited = vi.fn().mockResolvedValue({ error: { status: 429 } });
    expect(await requestLoginCode(client({ signInWithOtp: limited }), 'a@b.test')).toEqual({
      ok: false,
      kind: 'rate_limit',
    });
  });
  it('reports only a request that never reached the server', async () => {
    const down = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    expect(await requestLoginCode(client({ signInWithOtp: down }), 'a@b.test')).toEqual({
      ok: false,
      kind: 'offline',
    });
    const never = vi.fn(() => new Promise(() => {}));
    expect(
      await requestLoginCode(client({ signInWithOtp: never }), 'a@b.test', { timeoutMs: 5 }),
    ).toEqual({
      ok: false,
      kind: 'timeout',
    });
  });
});

describe('verifyLoginCode', () => {
  it('signs in with the emailed code', async () => {
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    expect(await verifyLoginCode(client({ verifyOtp }), 'a@b.test', '123456')).toEqual({
      ok: true,
    });
    expect(verifyOtp).toHaveBeenCalledWith({ email: 'a@b.test', token: '123456', type: 'email' });
  });
  it('tells a wrong code, too many tries and a dead connection apart', async () => {
    const run = (result) =>
      verifyLoginCode(
        client({ verifyOtp: vi.fn().mockResolvedValue(result) }),
        'a@b.test',
        '000000',
      );
    expect(await run({ error: { status: 403 } })).toEqual({ ok: false, kind: 'invalid' });
    expect(await run({ error: { status: 429 } })).toEqual({ ok: false, kind: 'rate_limit' });
    expect(await run({ error: { status: 0 } })).toEqual({ ok: false, kind: 'offline' });
  });
});

it('accepts exactly six digits', () => {
  for (const good of ['000000', '123456']) expect(CODE_PATTERN.test(good)).toBe(true);
  for (const bad of ['12345', '1234567', '12345a', ' 12345', ''])
    expect(CODE_PATTERN.test(bad)).toBe(false);
});
