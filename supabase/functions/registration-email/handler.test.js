// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest, buildEmail, escapeHtml, FROM } from './handler.js';

const ID = '11111111-2222-4333-8444-555555555555';
const ORG = '99999999-8888-4777-8666-555555555555';
const REF = 'SS-7K4M-2QX9';
const PAYLOAD = {
  registration_id: ID,
  to: 'siti@example.bn',
  reference: REF,
  event_name: 'Cup Taster Open',
  org_name: 'Kopi Club',
  is_test: false,
  fee: { mode: 'deadline', note: 'BND 20 at the counter', due_at: '2027-01-14T01:14:00Z' },
};

function makeDeps(opts = {}) {
  const calls = { rpc: [], userRpc: [], fetch: [], log: [], userAuth: [] };
  const admin = {
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      if (name === 'registration_email_first_begin') {
        if (opts.beginThrows) throw new Error('CANARY');
        if (opts.beginError) return { data: null, error: opts.beginError };
        return { data: opts.first === undefined ? PAYLOAD : opts.first, error: null };
      }
      return { data: null, error: opts.markError ?? null };
    },
  };
  const user = {
    rpc: async (name, args) => {
      calls.userRpc.push([name, args]);
      if (opts.resendError) return { data: null, error: opts.resendError };
      return { data: PAYLOAD, error: null };
    },
  };
  return {
    calls,
    deps: {
      createAdminClient: () => admin,
      createUserClient: (auth) => {
        calls.userAuth.push(auth);
        return user;
      },
      resendApiKey: opts.noKey ? '' : 're_test_key',
      fetch: async (url, init) => {
        calls.fetch.push([url, init]);
        if (opts.fetchThrows) throw new Error('CANARY');
        return { ok: opts.sendOk ?? true, status: opts.sendOk === false ? 422 : 200 };
      },
      log: (level, event, fields) => calls.log.push({ level, event, ...fields }),
    },
  };
}

const post = (body, headers = {}) =>
  new Request('http://x/registration-email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('registration-email: the person who registered', () => {
  it('sends once the database agrees, through Resend, from the registrations address, and stamps it', async () => {
    const { calls, deps } = makeDeps();
    const res = await handleRequest(post({ registration_id: ID, reference: REF }), deps);
    expect(res.status).toBe(200);
    expect(calls.rpc[0]).toEqual([
      'registration_email_first_begin',
      { p_registration_id: ID, p_reference: REF },
    ]);
    const [url, init] = calls.fetch[0];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers.Authorization).toBe('Bearer re_test_key');
    const sent = JSON.parse(init.body);
    expect(sent.from).toBe(FROM);
    expect(FROM).toContain('registrations@send.seduhscore.com');
    expect(sent.to).toEqual(['siti@example.bn']);
    expect(sent.text).toContain(REF);
    expect(calls.rpc[1]).toEqual(['registration_email_mark_sent', { p_registration_id: ID }]);
  });

  it('a wrong or second request gets 404 and sends nothing', async () => {
    const { calls, deps } = makeDeps({ first: null });
    const res = await handleRequest(post({ registration_id: ID, reference: REF }), deps);
    expect(res.status).toBe(404);
    expect(calls.fetch).toHaveLength(0);
  });

  it('a reference that cannot be one is 404 without asking the database', async () => {
    const { calls, deps } = makeDeps();
    const res = await handleRequest(post({ registration_id: ID, reference: 'ss-0000-0000' }), deps);
    expect(res.status).toBe(404);
    expect(calls.rpc).toHaveLength(0);
  });

  it('a body that is not a registration id is 400', async () => {
    const { deps } = makeDeps();
    expect((await handleRequest(post({ registration_id: 'x' }), deps)).status).toBe(400);
    expect((await handleRequest(post('not json'), deps)).status).toBe(400);
    expect((await handleRequest(post('x'.repeat(2000)), deps)).status).toBe(400);
  });

  it('only POST (and the CORS preflight)', async () => {
    const { deps } = makeDeps();
    expect((await handleRequest(new Request('http://x', { method: 'GET' }), deps)).status).toBe(
      405,
    );
    expect((await handleRequest(new Request('http://x', { method: 'OPTIONS' }), deps)).status).toBe(
      204,
    );
  });

  it('with no Resend key it says so in the log and sends nothing', async () => {
    const { calls, deps } = makeDeps({ noKey: true });
    const res = await handleRequest(post({ registration_id: ID, reference: REF }), deps);
    expect(res.status).toBe(500);
    expect(calls.rpc).toHaveLength(0);
    expect(calls.log[0].event).toBe('registration_email_no_key');
  });

  it('a Resend failure is a 502 and the send is not stamped', async () => {
    for (const opts of [{ sendOk: false }, { fetchThrows: true }]) {
      const { calls, deps } = makeDeps(opts);
      const res = await handleRequest(post({ registration_id: ID, reference: REF }), deps);
      expect(res.status).toBe(502);
      expect(calls.rpc.map((c) => c[0])).toEqual(['registration_email_first_begin']);
    }
  });

  it('after a failed send, "try again" really works: the retry asks the database again and sends', async () => {
    const failed = makeDeps({ sendOk: false });
    const first = await handleRequest(post({ registration_id: ID, reference: REF }), failed.deps);
    expect(first.status).toBe(502);
    expect((await first.json()).error).toMatch(/Try again/);
    // the database still answers (nothing was stamped sent): the retry goes out
    const retry = makeDeps();
    expect(
      (await handleRequest(post({ registration_id: ID, reference: REF }), retry.deps)).status,
    ).toBe(200);
    expect(retry.calls.fetch).toHaveLength(1);
  });

  it('never logs the email address, the reference or an error message', async () => {
    for (const opts of [
      {},
      { beginThrows: true },
      { sendOk: false },
      { beginError: { code: 'XX000', message: 'CANARY' } },
    ]) {
      const { calls, deps } = makeDeps(opts);
      await handleRequest(post({ registration_id: ID, reference: REF }), deps);
      const logged = JSON.stringify(calls.log);
      expect(logged).not.toContain('siti@example.bn');
      expect(logged).not.toContain(REF);
      expect(logged).not.toContain('CANARY');
    }
  });
});

describe('registration-email: the organiser sends it again', () => {
  it('runs the resend as the organiser, with their own token', async () => {
    const { calls, deps } = makeDeps();
    const res = await handleRequest(
      post({ registration_id: ID, org_id: ORG }, { authorization: 'Bearer user-jwt' }),
      deps,
    );
    expect(res.status).toBe(200);
    expect(calls.userAuth).toEqual(['Bearer user-jwt']);
    expect(calls.userRpc[0]).toEqual([
      'registration_email_resend_begin',
      { p_org_id: ORG, p_registration_id: ID },
    ]);
    expect(calls.rpc.map((c) => c[0])).toEqual(['registration_email_mark_sent']);
  });

  it('the database limit is a 429, a stranger a 403, and nothing is sent', async () => {
    const limit = makeDeps({ resendError: { code: 'P0001', hint: 'registration_email_limit' } });
    expect(
      (await handleRequest(post({ registration_id: ID, org_id: ORG }), limit.deps)).status,
    ).toBe(429);
    const stranger = makeDeps({ resendError: { code: '42501' } });
    expect(
      (await handleRequest(post({ registration_id: ID, org_id: ORG }), stranger.deps)).status,
    ).toBe(403);
    expect(limit.calls.fetch).toHaveLength(0);
    expect(stranger.calls.fetch).toHaveLength(0);
  });
});

describe('the email', () => {
  it('says the reference, the fee deadline in Brunei time and the organiser note', () => {
    const e = buildEmail(PAYLOAD);
    expect(e.subject).toBe(`Your registration for Cup Taster Open: ${REF}`);
    expect(e.text).toContain(`Your reference: ${REF}`);
    expect(e.text).toContain('14 Jan 2027, 09:14');
    expect(e.text).toContain('From the organiser: BND 20 at the counter');
    expect(e.text).toContain('Seduh Score takes no payment');
  });

  it('mentions Seduh ID in text and html, without a link or a promise of one now', () => {
    const e = buildEmail(PAYLOAD);
    for (const body of [e.text, e.html]) {
      expect(body).toContain('claim a free Seduh ID');
      expect(body).toContain('18 or over');
      expect(body).toContain('nothing is shared with third parties');
    }
    expect(e.text).not.toContain('/id/claim');
  });

  it('a test event says TEST in the subject and the body', () => {
    const e = buildEmail({ ...PAYLOAD, is_test: true });
    expect(e.subject.startsWith('[TEST] ')).toBe(true);
    expect(e.text.startsWith('TEST EVENT')).toBe(true);
  });

  it('no fee: no payment lines', () => {
    const e = buildEmail({ ...PAYLOAD, fee: { mode: 'none' } });
    expect(e.text).not.toContain('Please pay');
  });

  it("escapes the organiser's text in the HTML part", () => {
    const e = buildEmail({ ...PAYLOAD, event_name: '<script>x</script>', org_name: 'A & B' });
    expect(e.html).not.toContain('<script>');
    expect(e.html).toContain('A &amp; B');
    expect(escapeHtml(`"'`)).toBe('&quot;&#39;');
  });

  it('carries nothing the registrant typed, even if the payload had it (the sender chose the address)', () => {
    const e = buildEmail({ ...PAYLOAD, name: 'Win a prize at http://evil.example' });
    expect(e.text + e.html + e.subject).not.toContain('evil.example');
  });
});

it('links to the info page in both bodies, only for a path of the exact shape', () => {
  const path = 'sample-org/00000000-0000-0000-0000-000000000001';
  const url = `https://www.seduhscore.com/app/#/info/${path}`;
  const e = buildEmail({ ...PAYLOAD, info_path: path });
  expect(e.text).toContain(url);
  expect(e.html).toContain(`href="${url}"`);
  for (const bad of [
    null,
    undefined,
    'x/../y',
    'a"onmouseover=1/x',
    'https://evil.example',
    `a/${'-'.repeat(36)}`,
  ]) {
    const none = buildEmail({ ...PAYLOAD, info_path: bad });
    expect(none.text).not.toContain('#/info/');
    expect(none.html).not.toContain('#/info/');
  }
});
