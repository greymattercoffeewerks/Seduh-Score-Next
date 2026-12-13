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
  await post({ ...form, action: 'submit', code }, deps);
  const args = rpc.mock.calls.at(-1)[1];
  expect(args.p_digest).toEqual(digest);
  expect(args.p_form).not.toHaveProperty('code');
  expect(messages[1]).toContain('2 working days');
  await post({ ...form, email: 'different@example.test', action: 'submit', code }, deps);
  expect(rpc.mock.calls.at(-1)[1].p_digest).not.toEqual(digest);
});

it('reports the committed approval if welcome delivery fails, without disclosing the link', async () => {
  const rpc = vi
    .fn()
    .mockResolvedValueOnce({ data: { email: form.email, exists: true } })
    .mockResolvedValueOnce({ data: { owner_id: 'fake', slug: 'demo' } });
  const generateLink = vi
    .fn()
    .mockResolvedValue({
      data: { user: { id: 'fake' }, properties: { action_link: 'https://example.test/fake' } },
    });
  const result = await post(
    { action: 'approve', id: 'fake', slug: 'demo' },
    {
      caller: { rpc },
      service: { auth: { admin: { generateLink } } },
      resend: 'fake',
      fetch: vi.fn().mockRejectedValue(new Error()),
    },
  );
  expect(await result.json()).toEqual({ ok: true, sent: false });
  expect(generateLink).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'recovery', email: form.email }),
  );
});
