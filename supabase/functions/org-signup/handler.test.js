// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { handleRequest, validForm } from './handler.js';

const form = {
  org_name: 'Demo',
  display_name: 'Demo',
  contact_name: 'Sample',
  email: 'example@example.test',
  slug: 'demo',
  country: 'BN',
  plan: 'Community',
  formats: ['BTC'],
  size: '10-20',
  events: '2',
  message: '',
  consent: true,
};
const post = (data, deps) =>
  handleRequest(
    new Request('https://example.test', { method: 'POST', body: JSON.stringify(data) }),
    deps,
  );
it('requires consent and all request answers, with no unknown plans or formats', () => {
  expect(validForm(form)).toBe(true);
  for (const change of [
    { consent: false },
    { email: 'bad' },
    { plan: 'other' },
    { formats: [] },
    { events: '-1' },
    { contact_name: ' ' },
  ])
    expect(validForm({ ...form, ...change })).toBeFalsy();
});
it('accepts Liga Seduh and every format at once, and still refuses an unknown format', () => {
  const all = ['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh', 'Not sure'];
  expect(validForm({ ...form, formats: all })).toBe(true);
  expect(validForm({ ...form, formats: ['Liga Seduh'] })).toBe(true);
  expect(validForm({ ...form, formats: ['Liga'] })).toBeFalsy();
});
it('fails closed on Turnstile or throttling, without sending or persisting a code', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: true });
  const deps = {
    service: { rpc },
    turnstileSecret: 'fake',
    resend: 'fake',
    fetch: vi.fn().mockResolvedValue(Response.json({ success: false })),
  };
  const send = () => post({ ...form, action: 'code', token: 'fake' }, deps);
  expect(await (await send()).json()).toEqual({ hint: 'turnstile_failed' });
  expect(rpc.mock.calls.map(([, params]) => params.p_limit)).toEqual([30]);
  rpc.mockResolvedValue({ data: false });
  expect((await send()).status).toBe(429);
  expect(deps.fetch).toHaveBeenCalledTimes(1);
  expect(rpc.mock.calls.every(([name]) => name === 'signup_allow')).toBe(true);
});
it('never creates a user on gate refusal, and never takes the login address from the browser', async () => {
  const createUser = vi.fn().mockResolvedValue({ error: null });
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ error: { hint: 'signup_owner_required' } })
    .mockResolvedValueOnce({ data: { email: form.email } })
    .mockResolvedValueOnce({ error: { hint: 'org_slug_taken' } });
  const approve = () =>
    post(
      { action: 'approve', email: 'wrong@example.test', id: 'fake', slug: 'demo' },
      { caller: { rpc }, service: { auth: { admin: { createUser } } }, resend: 'fake' },
    );
  expect((await approve()).status).toBe(403);
  expect(createUser).not.toHaveBeenCalled();
  expect(await (await approve()).json()).toEqual({ hint: 'org_slug_taken' });
  expect(createUser).toHaveBeenCalledWith({
    email: form.email,
    email_confirm: true,
    app_metadata: { signup_request: 'fake' },
  });
});

it('sends only the emailed code digest to the database and binds it to the mailbox', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: true });
  const messages = [];
  const deps = {
    service: { rpc },
    turnstileSecret: 'fake',
    resend: 'fake',
    fetch: async (url, init) => {
      if (url.includes('resend.com')) messages.push(JSON.parse(init.body).text);
      return Response.json({ success: true });
    },
  };
  await post({ action: 'code', token: 'fake', email: form.email }, deps);
  const code = messages[0].match(/\d{6}/)[0];
  const digest = rpc.mock.calls.at(-1)[1].p_digest;
  await post({ ...form, action: 'submit', token: 'fake-submit', code }, deps);
  const args = rpc.mock.calls.at(-1)[1];
  expect(args.p_digest).toEqual(digest);
  expect(args.p_form).not.toHaveProperty('code');
  expect(args.p_form).not.toHaveProperty('token');
  expect(
    rpc.mock.calls.filter(([name]) => name === 'signup_allow').map(([, params]) => params.p_limit),
  ).toEqual([30, 3, 30, 6]);
  expect(messages[1]).toContain('2 working days');
  await post(
    { ...form, email: 'different@example.test', action: 'submit', token: 'fake-submit', code },
    deps,
  );
  expect(rpc.mock.calls.at(-1)[1].p_digest).not.toEqual(digest);
});

it.each([true, false])(
  'uses the one-hour welcome link and reports delivery (%s) separately from approval',
  async (sent) => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: { email: form.email, exists: true } })
      .mockResolvedValueOnce({ data: { owner_id: 'fake', slug: 'demo' } });
    const generateLink = vi.fn().mockResolvedValue({
      data: { user: { id: 'fake' }, properties: { action_link: 'https://example.test/fake' } },
    });
    const fetch = vi.fn().mockResolvedValue({ ok: sent });
    const result = await post(
      { action: 'approve', id: 'fake', slug: 'demo' },
      {
        caller: { rpc },
        service: { auth: { admin: { generateLink } } },
        resend: 'fake',
        fetch,
      },
    );
    expect(await result.json()).toEqual({ ok: true, sent });
    expect(JSON.parse(fetch.mock.calls[0][1].body).text).toContain('works for 1 hour');
    expect(generateLink).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'recovery', email: form.email }),
    );
  },
);

it.each(['code', 'submit', 'instant'])(
  'charges the email limit only after successful Turnstile on %s',
  async (action) => {
    const calls = [];
    const deps = {
      turnstileSecret: 'fake',
      resend: 'fake',
      service: {
        rpc: async (name, args) => {
          calls.push(args.p_limit);
          return { data: args.p_limit === 30 };
        },
      },
      fetch: async (_url, init) => {
        calls.push('check');
        return Response.json({ success: init.body.get('response') === 'verified' });
      },
    };
    for (const token of [undefined, 'invalid', 'verified']) {
      const response = await post({ ...form, action, token, code: '123456' }, deps);
      expect((await response.json()).hint).toBe(
        token === 'verified' ? 'rate_limited' : 'turnstile_failed',
      );
    }
    expect(calls).toEqual([30, 30, 'check', 30, 'check', action === 'code' ? 3 : 6]);
  },
);

// ---- instant Community sign-up ----
import { validInstant } from './handler.js';
const instantForm = {
  email: 'new@example.test',
  org_name: 'Brew Club',
  slug: 'brew-club',
  code: '123456',
  consent: true,
};
it('asks only for the mailbox, a code, a name, an address and the tick', () => {
  expect(validInstant(instantForm)).toBe(true);
  for (const change of [
    { consent: false },
    { email: 'bad' },
    { org_name: ' ' },
    { slug: '' },
    { code: '12345' },
    { org_name: 'x'.repeat(81) },
  ])
    expect(validInstant({ ...instantForm, ...change })).toBeFalsy();
});
function instantDeps(rpcAnswers, admin) {
  const rpc = vi.fn(async (name) => rpcAnswers[name] ?? { data: true });
  return {
    rpc,
    deps: {
      service: { rpc, auth: { admin } },
      turnstileSecret: 'fake',
      resend: 'fake',
      fetch: vi.fn(async (url) =>
        String(url).includes('turnstile') ? Response.json({ success: true }) : new Response('{}'),
      ),
    },
  };
}
const sendInstant = (deps, extra = {}) =>
  post({ ...instantForm, action: 'instant', token: 'fake', ...extra }, deps);
it('creates the login and the organisation only when the database says so, then hands back a one-time token', async () => {
  const admin = {
    createUser: vi.fn().mockResolvedValue({ error: null }),
    generateLink: vi.fn().mockResolvedValue({
      data: { user: { id: 'owner-1' }, properties: { hashed_token: 'hash', action_link: 'NEVER' } },
    }),
  };
  const { rpc, deps } = instantDeps(
    {
      instant_org_signup: { data: { id: 'req-1', auto: true, slug: 'brew-club' } },
      signup_auto_approve: { data: { slug: 'brew-club', owner_id: 'owner-1' } },
    },
    admin,
  );
  const body = await (await sendInstant(deps)).json();
  expect(body).toMatchObject({ ok: true, mode: 'instant', slug: 'brew-club', tokenHash: 'hash' });
  expect(JSON.stringify(body)).not.toContain('NEVER');
  expect(admin.createUser).toHaveBeenCalledWith({
    email: 'new@example.test',
    email_confirm: true,
    app_metadata: { signup_request: 'req-1' },
  });
  expect(rpc).toHaveBeenCalledWith('signup_auto_approve', { p_id: 'req-1' });
});
it('leaves a request the database did not approve in the queue, and creates no login', async () => {
  const admin = { createUser: vi.fn(), generateLink: vi.fn() };
  const { rpc, deps } = instantDeps(
    { instant_org_signup: { data: { id: 'req-2', auto: false, reason: 'brand_name' } } },
    admin,
  );
  expect(await (await sendInstant(deps)).json()).toMatchObject({ ok: true, mode: 'queued' });
  expect(admin.createUser).not.toHaveBeenCalled();
  expect(rpc.mock.calls.map(([name]) => name)).not.toContain('signup_auto_approve');
});
it('falls back to the queue, never a half-made organisation, when a step fails', async () => {
  const failingUser = {
    createUser: vi.fn().mockResolvedValue({ error: { message: 'x' } }),
    generateLink: vi.fn(),
  };
  const first = instantDeps(
    { instant_org_signup: { data: { id: 'r', auto: true, slug: 'brew-club' } } },
    failingUser,
  );
  expect(await (await sendInstant(first.deps)).json()).toMatchObject({ mode: 'queued' });
  expect(first.rpc.mock.calls.map(([name]) => name)).not.toContain('signup_auto_approve');
  const admin = { createUser: vi.fn().mockResolvedValue({ error: null }), generateLink: vi.fn() };
  const second = instantDeps(
    {
      instant_org_signup: { data: { id: 'r', auto: true, slug: 'brew-club' } },
      signup_auto_approve: { error: { hint: 'signup_closed' } },
    },
    admin,
  );
  expect(await (await sendInstant(second.deps)).json()).toMatchObject({ mode: 'queued' });
  expect(admin.generateLink).not.toHaveBeenCalled();
});
it('never returns a token for a login that is not the one just made', async () => {
  const admin = {
    createUser: vi.fn().mockResolvedValue({ error: null }),
    generateLink: vi.fn().mockResolvedValue({
      data: { user: { id: 'someone-else' }, properties: { hashed_token: 'hash' } },
    }),
  };
  const { deps } = instantDeps(
    {
      instant_org_signup: { data: { id: 'r', auto: true, slug: 'brew-club' } },
      signup_auto_approve: { data: { slug: 'brew-club', owner_id: 'owner-1' } },
    },
    admin,
  );
  expect((await (await sendInstant(deps)).json()).tokenHash).toBeNull();
});
it('passes the database refusal hint through and still needs the robot check and the code', async () => {
  const { deps } = instantDeps({ instant_org_signup: { error: { hint: 'slug_taken' } } }, {});
  expect(await (await sendInstant(deps)).json()).toEqual({ hint: 'slug_taken' });
  const bad = instantDeps({}, {});
  bad.deps.fetch = vi.fn().mockResolvedValue(Response.json({ success: false }));
  expect(await (await sendInstant(bad.deps)).json()).toEqual({ hint: 'turnstile_failed' });
  expect(bad.rpc.mock.calls.map(([name]) => name)).not.toContain('instant_org_signup');
});
