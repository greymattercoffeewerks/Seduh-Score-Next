// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { fakeAdapter, providerUnits } from './fake.js';
import { matches, handleRequest as callback } from '../../billing-callback/handler.js';
import { handleRequest as checkout } from '../../billing-checkout/handler.js';
import { handleRequest as refund } from '../../billing-refund/handler.js';
import { handleRequest as reconcile, message } from '../../billing-reconcile/handler.js';
const billing = 'https://example.test/app/#/billing';
const adapter = fakeAdapter({ env: 'test' });
it.each([
  ['BND', 2500],
  ['JPY', 25],
  ['KWD', 25000],
])('keeps %s minor units', (c, n) => expect(providerUnits(n, c)).toBe(n));
it('rejects fractions, live mode and malformed input', () => {
  expect(() => providerUnits(1.01, 'BND')).toThrow();
  expect(() => fakeAdapter({ env: 'live' })).toThrow();
  expect(adapter.parseReturn(null)).toEqual({ providerRef: '', successIndicator: '', message: '' });
  expect(adapter.parseReturn(new URLSearchParams('Message=paid')).message).toBe('paid');
  expect(matches('', '')).toBe(false);
  expect(matches('x', 'xx')).toBe(false);
  expect(matches('x', 'x')).toBe(true);
});
const post = (body) =>
  new Request('https://example.test', { method: 'POST', body: JSON.stringify(body) });
function setup(mode = 'success') {
  let row;
  const service = {
    rpc: vi.fn(async (name, args) => {
      if (name === 'billing_checkout')
        return {
          data: { orderId: 'one', currency: 'BND', amountMinor: 2500, idempotencyKey: 'test' },
        };
      if (name === 'billing_attach')
        row = {
          ref: args.p_ref,
          indicator: args.p_indicator,
          id: 'one',
          created: new Date().toISOString(),
        };
      if (name === 'billing_pending')
        return { data: row && (!args.p_ref || row.ref === args.p_ref) ? [row] : [] };
      return { data: [] };
    }),
  };
  const caller = {
    auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
    rpc: vi.fn(async () => ({ data: { ref: row.ref } })),
  };
  const d = {
    caller,
    billing,
    service,
    mode,
    scheduled: true,
    adapter: fakeAdapter({ env: 'test', mode }),
  };
  return {
    d,
    row: () => row,
    events: () =>
      service.rpc.mock.calls.filter(([n]) => n === 'billing_apply_event').map(([, a]) => a),
  };
}
it('does not expose the indicator or forward client money and repeats one event identity', async () => {
  const { d, row, events } = setup('double');
  const res = await checkout(post({ amountMinor: 1 }), d);
  expect(await res.json()).toEqual({ redirectUrl: billing + '?order=one' });
  expect(d.service.rpc.mock.calls[0][1]).not.toHaveProperty('amountMinor');
  expect(events()).toHaveLength(2);
  expect(events()[0]).toEqual(events()[1]);
  expect(events()[0].p_minor).toBe(2500);
  expect(row().indicator).toBeTruthy();
});
it('unknown, wrong and pending all query the provider and grant nothing', async () => {
  const { d, row, events } = setup('abandon');
  await checkout(post({}), d);
  const spy = vi.spyOn(d.adapter, 'fetchStatus');
  const get = (ref, value) =>
    callback(
      new Request(
        'https://example.test/?' + new URLSearchParams({ OrderId: ref, successIndicator: value }),
      ),
      d,
    );
  const unknown = await get('unknown', 'x');
  const wrong = await get(row().ref, 'x');
  expect(wrong.status).toBe(302);
  expect([...wrong.headers]).toEqual([...unknown.headers]);
  await get(row().ref, row().indicator);
  expect(spy).toHaveBeenCalledTimes(3);
  expect(events()).toEqual([]);
  spy.mockResolvedValue({ status: 'paid', amountMinor: 1, currency: 'BND' });
  await get(row().ref, row().indicator);
  expect(events()[0].p_minor).toBe(1); // SQL 115 disputes it atomically
});
it.each([
  ['late', 'paid'],
  ['abandon', 'expired'],
])('recovers %s', async (mode, status) => {
  const { d, events, row } = setup(mode);
  await checkout(post({}), d);
  row().created = new Date(Date.now() - 90000000).toISOString();
  d.adapter = fakeAdapter({ env: 'test', now: () => Date.now() + 90000000 });
  await reconcile(post({}), d);
  expect(events()[0].p_kind).toBe(status);
});
it('releases a refused void without recording money', async () => {
  const { d } = setup('refuse-void');
  await checkout(post({}), d);
  expect(await (await refund(post({ id: 'one', voidOrder: true }), d)).json()).toEqual({
    hint: 'void_window_closed',
  });
  expect(d.service.rpc).toHaveBeenCalledWith('billing_finish_void', { p_id: 'one', p_ok: false });
});
it('marks test receipts, omits unset registration and keeps USD off mail', () => {
  const { text } = message(
    {
      test: true,
      kind: 'paid',
      amount: 2500,
      receipt: { seller: 'Seller', name: 'Name', organisation: 'Org', from: '1', until: '2' },
      number: 17,
      sku: 'per_event',
    },
    billing,
  );
  expect(text).toContain('TEST');
  expect(text).toContain('BND 25.00');
  expect(text).not.toMatch(/USD|undefined|registration/);
});
it('closes the fake void window at Brunei midnight', async () => {
  let ms = Date.parse('2026-12-16T15:59:59Z');
  const fake = fakeAdapter({ env: 'test', now: () => ms });
  const { providerRef } = await fake.createCheckout({
    orderId: 'order',
    amountMinor: 2500,
    currency: 'BND',
    returnUrl: billing,
    idempotencyKey: 'order',
  });
  expect((await fake.void({ providerRef })).status).toBe('voided');
  ms += 1000;
  await expect(fake.void({ providerRef })).rejects.toThrow('void_window_closed');
});
