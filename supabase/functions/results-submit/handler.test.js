// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { handleRequest, validForm } from './handler.js';
import { codeEmail, approvedEmail, declinedEmail } from './emails.js';

const form = {
  email: 'Sender@Example.test',
  consent: true,
  sender_name: 'Sample Sender',
  organiser_name: 'Sample Coffee Collective',
  proof_url: 'https://example.test/event',
  event: {
    name: 'Sample Cup',
    event_date: '2027-01-17',
    venue: 'Hall',
    city: 'BSB',
    competition_name: null,
    extra: 'x',
  },
  placings: [
    { place: 1, name: 'A', team: 'T', country: 'BN', admin: true },
    { place: 2, name: 'B' },
  ],
};
const post = (data, deps, headers = {}) =>
  handleRequest(
    new Request('https://example.test', { method: 'POST', headers, body: JSON.stringify(data) }),
    deps,
  );
const okDeps = (rpc) => ({
  service: { rpc },
  turnstileSecret: 'fake',
  resend: 'fake',
  fetch: vi.fn(async (url) =>
    String(url).includes('turnstile')
      ? Response.json({ success: true })
      : new Response('{}', { status: 200 }),
  ),
});

it('checks the shape only: consent, text sizes, 1 to 64 placings, no array event', () => {
  expect(validForm(form)).toBe(true);
  for (const change of [
    { consent: false },
    { email: 'bad' },
    { sender_name: 'x'.repeat(81) },
    { organiser_name: 5 },
    { proof_url: 'x'.repeat(301) },
    { event: [] },
    { event: null },
    { placings: [] },
    { placings: Array(65).fill({ place: 1, name: 'A' }) },
  ])
    expect(validForm({ ...form, ...change })).toBeFalsy();
});

it('fails closed on Turnstile or throttling, sending no code and storing nothing', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: true });
  const deps = {
    service: { rpc },
    turnstileSecret: 'fake',
    resend: 'fake',
    fetch: vi.fn().mockResolvedValue(Response.json({ success: false })),
  };
  expect(
    await (await post({ action: 'code', email: form.email, token: 't' }, deps)).json(),
  ).toEqual({
    hint: 'turnstile_failed',
  });
  rpc.mockResolvedValue({ data: false });
  expect((await post({ action: 'code', email: form.email, token: 't' }, deps)).status).toBe(429);
  expect(rpc.mock.calls.every(([name]) => name === 'signup_allow')).toBe(true);
  expect(deps.fetch).toHaveBeenCalledTimes(1);
});

it('stores the emailed code under a results-only key, never the organiser sign-up key', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: true });
  const res = await post({ action: 'code', email: form.email, token: 't' }, okDeps(rpc));
  expect(await res.json()).toEqual({ ok: true });
  const store = rpc.mock.calls.find(([name]) => name === 'signup_code');
  expect(store[1].p_email).toBe('results:sender@example.test');
});

it('sends only known keys to the database, in lower case, and refuses a bad code shape', async () => {
  const rpc = vi.fn().mockResolvedValue({ data: true });
  const deps = okDeps(rpc);
  expect(
    await (await post({ ...form, action: 'submit', token: 't', code: '12' }, deps)).json(),
  ).toEqual({
    hint: 'bad_request',
  });
  const res = await post(
    { ...form, action: 'submit', token: 't', code: '123456', is_admin: true },
    deps,
  );
  expect(await res.json()).toEqual({ ok: true, sent: true });
  const call = rpc.mock.calls.find(([name]) => name === 'submit_results_public')[1];
  expect(Object.keys(call.p_form).sort()).toEqual(
    ['consent', 'email', 'event', 'organiser_name', 'placings', 'proof_url', 'sender_name'].sort(),
  );
  expect(call.p_form.email).toBe('sender@example.test');
  expect(call.p_form.event).not.toHaveProperty('extra');
  expect(call.p_form.placings[0]).not.toHaveProperty('admin');
  expect(call.p_digest).toMatch(/^[0-9a-f]{64}$/);
  expect(call.p_fp).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(call)).not.toContain('123456');
});

it('relays the database refusal hint and nothing else', async () => {
  const rpc = vi.fn(async (name) =>
    name === 'submit_results_public'
      ? { error: { hint: 'code_invalid', message: 'secret detail' } }
      : { data: true },
  );
  const res = await post({ ...form, action: 'submit', token: 't', code: '123456' }, okDeps(rpc));
  expect(await res.json()).toEqual({ hint: 'code_invalid' });
});

it('rejects oversized or non-object bodies and every non-POST method', async () => {
  const deps = okDeps(vi.fn());
  expect((await post({ pad: 'x'.repeat(31000) }, deps)).status).toBe(400);
  const res = await handleRequest(
    new Request('https://example.test', { method: 'POST', body: '"text"' }),
    deps,
  );
  expect(res.status).toBe(400);
  expect(
    (await handleRequest(new Request('https://example.test', { method: 'GET' }), deps)).status,
  ).toBe(405);
});

it('decides as the caller, emails the sender, and never returns the sender address', async () => {
  const caller = {
    rpc: vi.fn().mockResolvedValue({
      data: {
        status: 'approved',
        submission_id: 'id-1',
        sender_email: 'sender@example.test',
        event_name: 'Sample Cup',
        note: null,
      },
    }),
  };
  const secret = 'ab'.repeat(32);
  const deps = okDeps(vi.fn().mockResolvedValue({ data: secret }));
  const res = await post(
    {
      action: 'approve',
      id: 'id-1',
      created_at_exact: '2026-12-24 03:13:32.093948+00',
      check_method: 'known_to_me',
    },
    { ...deps, caller },
  );
  const body = await res.json();
  expect(body).toEqual({ ok: true, status: 'approved', sent: true, claim_links: true });
  expect(JSON.stringify(body)).not.toContain('example.test');
  expect(JSON.stringify(body)).not.toContain(secret);
  expect(deps.service.rpc).toHaveBeenCalledWith('results_public_make_claims', {
    p_submission_id: 'id-1',
  });
  // the secret reaches only the sender's email, in the URL fragment
  const sent = JSON.parse(
    deps.fetch.mock.calls.find((c) => String(c[0]).includes('resend'))[1].body,
  );
  expect(sent.text).toContain('https://www.seduhscore.com/results-claims/#' + secret);
  expect(caller.rpc).toHaveBeenCalledWith('admin_review_results_public', {
    p_id: 'id-1',
    p_decision: 'approve',
    p_note: null,
    p_check_method: 'known_to_me',
    p_expected_created_at: '2026-12-24 03:13:32.093948+00',
  });
  const refused = await post(
    { action: 'reject', id: 'id-1', created_at_exact: 'x' },
    {
      ...deps,
      caller: { rpc: vi.fn().mockResolvedValue({ error: { hint: 'signup_owner_required' } }) },
    },
  );
  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ hint: 'signup_owner_required' });
});

it('puts nothing the sender typed into an email header, and escapes it in the body', () => {
  for (const mail of [
    codeEmail('123456'),
    approvedEmail('<b>x</b>', 'https://e.test'),
    declinedEmail('<b>x</b>', '<i>n</i>'),
  ]) {
    expect(mail.subject).not.toContain('<');
    expect(mail.html).not.toContain('<b>x</b>');
  }
});

it('agrees with the form and the database on the link: up to 300 characters pass the shape check, 301 do not', () => {
  const link = (n) => 'https://example.com/' + 'a'.repeat(n - 20);
  expect(validForm({ ...form, proof_url: link(300) })).toBe(true);
  expect(validForm({ ...form, proof_url: link(301) })).toBeFalsy();
  expect(validForm({ ...form, proof_url: 'https://example.com/results-post' })).toBe(true);
  expect(validForm({ ...form, proof_url: null })).toBe(true);
});

it('still approves and emails when the claim links cannot be made, and says so', async () => {
  const caller = {
    rpc: vi.fn().mockResolvedValue({
      data: {
        status: 'approved',
        submission_id: 'id-1',
        sender_email: 's@example.test',
        event_name: 'Sample Cup',
        note: null,
      },
    }),
  };
  for (const made of [{ error: { message: 'boom' } }, { data: null }, { data: 'not-a-secret' }]) {
    const deps = okDeps(vi.fn().mockResolvedValue(made));
    const res = await post(
      { action: 'approve', id: 'id-1', created_at_exact: 'x', check_method: 'known_to_me' },
      { ...deps, caller },
    );
    expect(await res.json()).toEqual({
      ok: true,
      status: 'approved',
      sent: true,
      claim_links: false,
    });
  }
});

it('a reject never makes claim links', async () => {
  const caller = {
    rpc: vi.fn().mockResolvedValue({
      data: {
        status: 'rejected',
        submission_id: 'id-1',
        sender_email: 's@example.test',
        event_name: 'Sample Cup',
        note: null,
      },
    }),
  };
  const deps = okDeps(vi.fn());
  const res = await post(
    { action: 'reject', id: 'id-1', created_at_exact: 'x' },
    { ...deps, caller },
  );
  expect(await res.json()).toEqual({ ok: true, status: 'rejected', sent: true });
  expect(deps.service.rpc).not.toHaveBeenCalled();
});

it('the approved email names the links page only when there are links, and escapes the event name', () => {
  const plain = approvedEmail('Sample Cup', 'https://e.test/');
  expect(plain.text).not.toContain('links page');
  const withLinks = approvedEmail(
    '<b>x</b>',
    'https://e.test/',
    'https://e.test/c/#' + 'cd'.repeat(32),
  );
  expect(withLinks.text).toContain('Open the links page');
  expect(withLinks.html).not.toContain('<b>x</b>');
});
