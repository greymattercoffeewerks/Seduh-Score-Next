// @vitest-environment node
// The reconcile loop's safety nets: a stuck void settles only from the provider's own answer, a closed order is
// re-checked only for a payment, and the late-payment alert goes to the operator and never to the buyer.
import { it, expect, vi, describe } from 'vitest';
import { handleRequest as reconcile } from '../../billing-reconcile/handler.js';
import { billingEmail } from '../../billing-reconcile/emails.js';
import { isScheduled } from './http.js';
const billing = 'https://example.test/app/#/billing';
const post = () => new Request('https://example.test', { method: 'POST', body: '{}' });
function run({
  pending = [],
  mail = [],
  status = { status: 'pending' },
  resend = 'key',
  operator = 'ops@example.test',
}) {
  const sent = [];
  const rpcs = [];
  const service = {
    rpc: vi.fn(async (name, args) => {
      rpcs.push([name, args]);
      if (name === 'billing_pending') return { data: pending };
      if (name === 'billing_mail') return { data: args.p_ack ? [] : mail };
      return { data: [] };
    }),
  };
  const adapter = {
    fetchStatus: vi.fn(async () => {
      if (status instanceof Error) throw status;
      return status;
    }),
    void: vi.fn(async () => ({ status: 'voided' })),
  };
  const d = {
    billing,
    service,
    scheduled: true,
    adapter,
    resend,
    operator,
    fetch: async (url, init) => {
      sent.push(JSON.parse(init.body));
      return { ok: true };
    },
  };
  return { d, adapter, rpcs, sent, call: async () => (await reconcile(post(), d)).json() };
}
const voiding = {
  id: 'o1',
  ref: '123',
  status: 'paid',
  voiding: true,
  created: new Date().toISOString(),
};
const closed = {
  id: 'o2',
  ref: '456',
  status: 'expired',
  voiding: false,
  created: new Date().toISOString(),
};
const finish = (rpcs) => rpcs.filter(([n]) => n === 'billing_finish_void').map(([, a]) => a);
const applied = (rpcs) => rpcs.filter(([n]) => n === 'billing_apply_event').map(([, a]) => a);

it('releases a stuck void when the provider still says paid, and never calls void again', async () => {
  const t = run({
    pending: [voiding],
    status: { status: 'paid', amountMinor: 2500, currency: 'BND' },
  });
  expect(await t.call()).toEqual({ failed: 0 });
  expect(finish(t.rpcs)).toEqual([{ p_id: 'o1', p_ok: false }]);
  expect(t.adapter.void).not.toHaveBeenCalled();
});
it('completes a stuck void when the provider says the order is no longer paid', async () => {
  const t = run({ pending: [voiding], status: { status: 'pending' } });
  await t.call();
  expect(finish(t.rpcs)).toEqual([{ p_id: 'o1', p_ok: true }]);
  expect(applied(t.rpcs)).toEqual([]);
});
it('leaves a stuck void alone when the provider answer cannot be read', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const t = run({ pending: [voiding], status: Error('provider_error') });
  expect(await t.call()).toEqual({ failed: 1 });
  expect(finish(t.rpcs)).toEqual([]);
  log.mockRestore();
});
it('re-checks a closed order only for a payment and never expires it again', async () => {
  const unpaid = run({
    pending: [{ ...closed, created: '2020-01-01T00:00:00Z' }],
    status: { status: 'pending' },
  });
  await unpaid.call();
  expect(applied(unpaid.rpcs)).toEqual([]);
  const paid = run({
    pending: [closed],
    status: { status: 'paid', amountMinor: 2500, currency: 'BND' },
  });
  await paid.call();
  expect(applied(paid.rpcs)).toEqual([
    { p_id: 'o2', p_kind: 'paid', p_minor: 2500, p_currency: 'BND' },
  ]);
});
const alert = {
  id: 'o2',
  kind: 'late-operator',
  email: 'buyer@example.test',
  amount: 2500,
  sku: 'annual',
  org: 'Org',
  orderStatus: 'expired',
  test: false,
};
it('sends the late-payment alert to the operator, not the buyer', async () => {
  const t = run({ mail: [alert] });
  expect(await t.call()).toEqual({ failed: 0 });
  expect(t.sent).toHaveLength(1);
  expect(t.sent[0].to).toEqual(['ops@example.test']);
  expect(JSON.stringify(t.sent[0])).not.toContain('buyer@example.test');
  expect(t.sent[0].subject).toBe('Late payment needs a decision');
  expect(t.sent[0].text).toContain('Org');
  expect(t.sent[0].text).toContain('expired');
});
it('does not send, and does not mark sent, when no operator address is set', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const t = run({ mail: [alert], operator: null });
  expect(await t.call()).toEqual({ failed: 1 });
  expect(t.sent).toEqual([]);
  expect(t.rpcs.filter(([n, a]) => n === 'billing_mail' && a.p_ack)).toEqual([]);
  log.mockRestore();
});
it('keeps the buyer’s name and email out of the operator alert and marks test orders', () => {
  const out = billingEmail({ ...alert, test: true, receipt: { name: 'Buyer Name' } }, billing);
  expect(out.subject).toMatch(/^TEST · /);
  expect(out.text + out.html).not.toMatch(/Buyer Name|buyer@example/);
});

// Why the 15-minute job answered 400 billing_unavailable on 22 Dec: the old gate compared the Authorization header
// with the function's own service key, and that string is not guaranteed to equal the key the job sends.
describe('scheduled gate', () => {
  const SECRET = 'cron-secret-value-123';
  const req = (headers = {}) => new Request('https://x.test/', { method: 'POST', headers });
  const run = (scheduled) =>
    reconcile(req(), {
      scheduled,
      service: { rpc: vi.fn(async () => ({ data: [] })) },
      adapter: {},
      billing: 'b',
      fetch: vi.fn(),
    });
  it('reproduces the 400: a key that differs from the injected one is refused as billing_unavailable', async () => {
    const injected = 'sb_secret_injected_value';
    const sent = 'Bearer eyJ.legacy.jwt';
    const oldGate = !!injected && sent === 'Bearer ' + injected;
    expect(oldGate).toBe(false);
    const res = await run(oldGate);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ hint: 'billing_unavailable' });
  });
  it('accepts only the exact secret in x-billing-cron', () => {
    expect(isScheduled(req({ 'x-billing-cron': SECRET }), SECRET)).toBe(true);
    expect(isScheduled(req({ 'x-billing-cron': SECRET + 'x' }), SECRET)).toBe(false);
    expect(isScheduled(req({ 'x-billing-cron': 'short' }), SECRET)).toBe(false);
    expect(isScheduled(req({ authorization: 'Bearer ' + SECRET }), SECRET)).toBe(false);
    expect(isScheduled(req(), SECRET)).toBe(false);
  });
  it('refuses every call when the secret is missing or empty, even with an empty header', () => {
    for (const secret of [undefined, null, '', 0])
      for (const h of [{}, { 'x-billing-cron': '' }, { 'x-billing-cron': 'anything' }])
        expect(isScheduled(req(h), secret)).toBe(false);
  });
  it('never logs the header or the secret', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = req({ 'x-billing-cron': 'WRONG-' + SECRET });
    const res = await run(isScheduled(r, SECRET));
    expect(res.status).toBe(400);
    expect(JSON.stringify(spy.mock.calls)).not.toContain(SECRET);
    spy.mockRestore();
  });
  it('the granted path runs the job', async () => {
    const res = await run(isScheduled(req({ 'x-billing-cron': SECRET }), SECRET));
    expect(res.status).toBe(200);
  });
});
