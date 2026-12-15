// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest, SITEVERIFY_URL } from './handler.js';

const EVENT = '11111111-2222-4333-8444-555555555555';
const REG = {
  registration_id: '22222222-3333-4444-8555-666666666666',
  reference: 'SS-7K4M-2QX9',
  event_name: 'Open',
};
const PAYLOAD = {
  to: 'siti@example.bn',
  reference: REG.reference,
  event_name: 'Open',
  org_name: 'Kopi Club',
  fee: { mode: 'none' },
};
const BODY = {
  org_slug: 'kopi-club',
  event_id: EVENT,
  contact: { name: 'Siti', email: 'siti@example.bn' },
  members: [],
  consent: true,
  website: '',
  turnstile_token: 'tok',
};

function makeDeps(opts = {}) {
  const calls = { rpc: [], fetch: [], log: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      if (name === 'submit_registration') {
        if (opts.submitError) return { data: null, error: opts.submitError };
        return { data: REG, error: null };
      }
      if (name === 'registration_email_first_begin') return { data: PAYLOAD, error: null };
      return { data: null, error: null };
    },
  };
  return {
    calls,
    deps: {
      createAdminClient: () => admin,
      turnstileSecret: opts.noSecret ? '' : 'ts-secret',
      resendApiKey: opts.noEmailKey ? '' : 're-key',
      fetch: async (url, init) => {
        calls.fetch.push([url, init]);
        if (url === SITEVERIFY_URL) {
          return { ok: true, json: async () => ({ success: opts.turnstile !== false }) };
        }
        return { ok: opts.emailOk !== false, status: opts.emailOk === false ? 500 : 200 };
      },
      log: (level, event, fields) => calls.log.push({ level, event, ...fields }),
    },
  };
}

const post = (body, headers = {}) =>
  new Request('http://x/registration-submit', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('registration-submit', () => {
  it('checks Turnstile first, then registers, then emails the confirmation', async () => {
    const { calls, deps } = makeDeps();
    const res = await handleRequest(post(BODY, { 'cf-connecting-ip': '1.2.3.4' }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, registration: REG, email: 'sent' });
    const [url, init] = calls.fetch[0];
    expect(url).toBe(SITEVERIFY_URL);
    expect(init.body.get('secret')).toBe('ts-secret');
    expect(init.body.get('response')).toBe('tok');
    expect(init.body.get('remoteip')).toBe('1.2.3.4');
    expect(calls.rpc.map((c) => c[0])).toEqual([
      'submit_registration',
      'registration_email_first_begin',
      'registration_email_mark_sent',
    ]);
    expect(calls.fetch[1][0]).toBe('https://api.resend.com/emails');
  });

  it('a failed or missing challenge writes nothing and sends nothing', async () => {
    for (const [opts, body] of [
      [{ turnstile: false }, BODY],
      [{}, { ...BODY, turnstile_token: '' }],
    ]) {
      const { calls, deps } = makeDeps(opts);
      const res = await handleRequest(post(body), deps);
      expect(res.status).toBe(403);
      expect((await res.json()).hint).toBe('turnstile_failed');
      expect(calls.rpc).toHaveLength(0);
    }
  });

  it('with no Turnstile secret it refuses every registration (fails closed)', async () => {
    const { calls, deps } = makeDeps({ noSecret: true });
    expect((await handleRequest(post(BODY), deps)).status).toBe(500);
    expect(calls.fetch).toHaveLength(0);
    expect(calls.rpc).toHaveLength(0);
  });

  it('passes the database refusals on with their hint, and the field for an invalid form', async () => {
    const cases = [
      [{ hint: 'registration_full' }, 409],
      [{ hint: 'registration_too_busy' }, 429],
      [{ hint: 'registration_not_found' }, 404],
      [{ hint: 'registration_invalid', details: 'contact.dob' }, 400],
    ];
    for (const [submitError, status] of cases) {
      const { calls, deps } = makeDeps({ submitError: { code: 'P0001', ...submitError } });
      const res = await handleRequest(post(BODY), deps);
      expect(res.status).toBe(status);
      const out = await res.json();
      expect(out.hint).toBe(submitError.hint);
      if (submitError.details) expect(out.field).toBe('contact.dob');
      expect(calls.fetch.filter((f) => f[0] !== SITEVERIFY_URL)).toHaveLength(0);
    }
  });

  it('an unknown database error is a 500 that does not leak', async () => {
    const { calls, deps } = makeDeps({ submitError: { code: 'XX000', message: 'CANARY' } });
    const res = await handleRequest(post(BODY), deps);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json()) + JSON.stringify(calls.log)).not.toContain('CANARY');
  });

  it('a failed email does not undo the registration: 200 with email failed, and not marked sent', async () => {
    const { calls, deps } = makeDeps({ emailOk: false });
    const res = await handleRequest(post(BODY), deps);
    expect(res.status).toBe(200);
    expect((await res.json()).email).toBe('failed');
    expect(calls.rpc.map((c) => c[0])).not.toContain('registration_email_mark_sent');
  });

  it('a bad body is 400 before Turnstile is asked', async () => {
    const { calls, deps } = makeDeps();
    for (const b of [{ ...BODY, event_id: 'x' }, { ...BODY, org_slug: 'Bad Slug' }, 'nope']) {
      expect((await handleRequest(post(b), deps)).status).toBe(400);
    }
    expect(calls.fetch).toHaveLength(0);
  });

  it('never logs the email, the name, the reference or the token', async () => {
    const { calls, deps } = makeDeps();
    await handleRequest(post(BODY), deps);
    const logged = JSON.stringify(calls.log);
    for (const secret of ['siti@example.bn', 'Siti', REG.reference, 'tok"', 'ts-secret']) {
      expect(logged).not.toContain(secret);
    }
  });
});
