// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest } from './handler.js';

const CANARY = /CANARY/;
function makeDeps(opts = {}) {
  const calls = { rpc: [], createUser: [], otp: [], log: [], order: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      calls.order.push(name);
      if (name === 'signup_allow') {
        const n = calls.rpc.filter(([r]) => r === 'signup_allow').length;
        return { data: opts.denyAllowAt !== n, error: null };
      }
      if (opts.beginError) return { data: null, error: { code: 'XX000', message: 'CANARY' } };
      return { data: opts.gate ?? { status: 'ok', codes_per_10_min: 5 }, error: null };
    },
    auth: {
      admin: {
        createUser: async (args) => {
          calls.createUser.push(args);
          calls.order.push('createUser');
          return { data: null, error: opts.createError ?? null };
        },
      },
    },
  };
  const otp = {
    auth: {
      signInWithOtp: async (args) => {
        calls.otp.push(args);
        calls.order.push('otp');
        return { data: {}, error: opts.otpError ?? null };
      },
    },
  };
  return {
    calls,
    deps: {
      createAdminClient: () => admin,
      createOtpClient: () => otp,
      turnstileSecret: 'secret',
      fetch: async () => ({ ok: true, json: async () => ({ success: opts.turnstile ?? true }) }),
      log: (level, event, fields) => calls.log.push({ level, event, ...fields }),
    },
  };
}
const req = (body, method = 'POST') =>
  new Request('https://x.test/seduh-join', {
    method,
    headers: { 'x-forwarded-for': '1.2.3.4' },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
const GOOD = { email: 'Ali@Example.com', token: 'tok' };

describe('seduh-join', () => {
  it('emails a code: lower-cased email, creates the login, OTP without creating', async () => {
    const { deps, calls } = makeDeps();
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(200);
    expect(calls.createUser).toEqual([{ email: 'ali@example.com', email_confirm: true }]);
    expect(calls.otp).toEqual([{ email: 'ali@example.com', options: { shouldCreateUser: false } }]);
  });
  it('writes the ticket join_seduh_id needs only after the budgets pass, and just before the code is sent', async () => {
    const { deps, calls } = makeDeps();
    await handleRequest(req(GOOD), deps);
    expect(calls.rpc.find(([n]) => n === 'seduh_join_ticket')[1]).toEqual({
      p_email: 'ali@example.com',
    });
    const order = calls.order;
    expect(order.indexOf('seduh_join_ticket')).toBeGreaterThan(order.lastIndexOf('signup_allow'));
    expect(order.indexOf('seduh_join_ticket')).toBeLessThan(order.indexOf('otp'));
    const denied = makeDeps({ denyAllowAt: 3 });
    await handleRequest(req(GOOD), denied.deps);
    expect(denied.calls.order).not.toContain('seduh_join_ticket');
  });
  it('checks the switch BEFORE any login or email exists', async () => {
    const { deps, calls } = makeDeps({ gate: { status: 'closed' } });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(503);
    expect((await res.json()).hint).toBe('join_closed');
    expect(calls.createUser).toHaveLength(0);
    expect(calls.otp).toHaveLength(0);
  });
  it('refuses past the daily cap with no login and no email', async () => {
    const { deps, calls } = makeDeps({ gate: { status: 'full' } });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(429);
    expect((await res.json()).hint).toBe('join_full');
    expect(calls.createUser).toHaveLength(0);
  });
  it('a failed Turnstile check touches nothing but the caller budget', async () => {
    const { deps, calls } = makeDeps({ turnstile: false });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(400);
    expect((await res.json()).hint).toBe('turnstile_failed');
    expect(calls.order).toEqual(['signup_allow']);
  });
  it('a missing challenge token never reaches the database', async () => {
    const { deps, calls } = makeDeps();
    const res = await handleRequest(req({ email: 'a@b.co' }), deps);
    expect(res.status).toBe(400);
    expect(calls.order).toEqual([]);
  });
  it('refuses a bad email, a bad body and a GET', async () => {
    const { deps } = makeDeps();
    expect((await handleRequest(req({ email: 'nope', token: 't' }), deps)).status).toBe(400);
    expect(
      (await handleRequest(new Request('https://x.test', { method: 'POST', body: '[]' }), deps))
        .status,
    ).toBe(400);
    expect((await handleRequest(req(null, 'GET'), deps)).status).toBe(405);
  });
  it('429 when the caller, the mailbox or the whole door is over budget, before any login', async () => {
    for (const at of [1, 2, 3]) {
      const { deps, calls } = makeDeps({ denyAllowAt: at });
      const res = await handleRequest(req(GOOD), deps);
      expect(res.status).toBe(429);
      expect(calls.createUser).toHaveLength(0);
    }
  });
  it('the same answer for an email that already has a login', async () => {
    const { deps } = makeDeps({ createError: { code: 'email_exists' } });
    expect((await handleRequest(req(GOOD), deps)).status).toBe(200);
  });
  it('never logs or returns an Auth message, an email or a token', async () => {
    const { deps, calls } = makeDeps({ beginError: true });
    const res = await handleRequest(req(GOOD), deps);
    expect(res.status).toBe(500);
    const all = JSON.stringify(calls.log) + (await res.text());
    expect(all).not.toMatch(CANARY);
    expect(all).not.toMatch(/example\.com|tok/);
  });
  it('maps an Auth rate limit and a send failure', async () => {
    let { deps } = makeDeps({ otpError: { status: 429 } });
    expect((await handleRequest(req(GOOD), deps)).status).toBe(429);
    ({ deps } = makeDeps({ otpError: { code: 'unexpected_failure', message: 'CANARY' } }));
    expect((await handleRequest(req(GOOD), deps)).status).toBe(502);
  });
});
