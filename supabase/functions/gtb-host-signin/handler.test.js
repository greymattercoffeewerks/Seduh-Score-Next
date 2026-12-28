// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest, PER_CALLER, NEW_HOSTS_TOTAL } from './handler.js';

function makeDeps(opts = {}) {
  const calls = { allow: [], createUser: [], log: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.allow.push([name, args.p_limit]);
      return { data: opts.denyAllowAt !== calls.allow.length, error: null };
    },
    auth: {
      admin: {
        createUser: async (args) => {
          calls.createUser.push(args);
          return { data: null, error: opts.createError ?? null };
        },
      },
    },
  };
  return {
    calls,
    deps: {
      createAdminClient: () => admin,
      turnstileSecret: 'turnstileSecret' in opts ? opts.turnstileSecret : 'secret',
      fetch: async () => ({ ok: true, json: async () => ({ success: opts.turnstile ?? true }) }),
      log: (level, event, fields) => calls.log.push({ level, event, ...fields }),
    },
  };
}
const req = (body, method = 'POST') =>
  new Request('https://x.test/gtb-host-signin', {
    method,
    headers: { 'x-forwarded-for': '1.2.3.4' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
const GOOD = { email: 'New@Example.com', token: 'tok' };

describe('gtb-host-signin', () => {
  it('makes a login with a lower-cased email and no password', async () => {
    const { deps, calls } = makeDeps();
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(calls.createUser).toEqual([{ email: 'new@example.com', email_confirm: true }]);
    expect(calls.allow).toEqual([
      ['signup_allow', PER_CALLER],
      ['signup_allow', NEW_HOSTS_TOTAL],
    ]);
  });

  it('answers the same when the login already exists', async () => {
    const { deps } = makeDeps({ createError: { code: 'email_exists' } });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it.each([
    ['the robot check fails', { turnstile: false }, 400],
    ['the caller is over budget', { denyAllowAt: 1 }, 429],
    ['the whole door is over budget', { denyAllowAt: 2 }, 429],
    ['the robot check is not set up', { turnstileSecret: undefined }, 500],
  ])('makes no login when %s', async (_, opts, status) => {
    const { deps, calls } = makeDeps(opts);
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(status);
    expect(calls.createUser).toHaveLength(0);
  });

  it.each([
    [{ email: 'nope', token: 'tok' }, 'bad_email'],
    [{ email: 'a@b.co,c@d.co', token: 'tok' }, 'bad_email'],
    [{ email: 'a@b.co' }, 'turnstile_failed'],
    [[], 'bad_request'],
  ])('refuses %j', async (body, hint) => {
    const { deps, calls } = makeDeps();
    const res = await handleRequest(req(body), deps);
    expect((await res.json()).hint).toBe(hint);
    expect(calls.createUser).toHaveLength(0);
  });

  it('never logs the email or an Auth message', async () => {
    const { deps, calls } = makeDeps({ createError: { code: 'x', message: 'CANARY' } });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(calls.log)).not.toMatch(/CANARY|example\.com/i);
  });
});
