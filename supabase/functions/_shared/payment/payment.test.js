// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { fakeAdapter, providerUnits, formatMinor } from './fake.js';
import { matches, handleRequest as callback } from '../../billing-callback/handler.js';
import { handleRequest as checkout } from '../../billing-checkout/handler.js';
import { handleRequest as refund } from '../../billing-refund/handler.js';
import { handleRequest as reconcile, message } from '../../billing-reconcile/handler.js';
const billing = 'https://example.test/app/#/billing';
const adapter = fakeAdapter({ env: 'test' });
it.each([
  ['BND', 2500, '25.00'],
  ['JPY', 25, '25'],
  ['KWD', 25000, '25.000'],
  ['KWD', 1, '0.001'],
])('keeps %s minor units and formats the currency exponent', (c, n, display) => {
  expect(providerUnits(n, c)).toBe(n);
  expect(formatMinor(n, c)).toBe(display);
});
it('rejects unknown currency exponents', () =>
  expect(() => formatMinor(2500, 'XYZ')).toThrow('invalid_amount'));
it('rejects fractions, live mode and malformed input', () => {
  expect(() => providerUnits(1.01, 'BND')).toThrow();
  expect(() => fakeAdapter({ env: 'live' })).toThrow();
  expect(adapter.parseReturn(null)).toEqual({ providerRef: '', successIndicator: '', message: '' });
  expect(adapter.parseReturn(new URLSearchParams('Message=paid')).message).toBe('paid');
  expect(matches('', '')).toBe(false);
  expect(matches('x', 'y')).toBe(false);
  expect(matches('abc', 'abd')).toBe(false);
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
it('never looks up an unknown reference and refuses a wrong indicator even for a fully paid order', async () => {
  const { d, row, events } = setup('abandon');
  await checkout(post({}), d);
  const spy = vi.spyOn(d.adapter, 'fetchStatus');
  const get = async (ref, value) => {
    const reply = await callback(
      new Request(
        'https://example.test/?' + new URLSearchParams({ OrderId: ref, successIndicator: value }),
      ),
      d,
    );
    expect(reply.status).toBe(302);
    expect(reply.headers.get('location')).toBe(billing);
    return { headers: [...reply.headers], body: await reply.text() };
  };
  const unknown = await get('unknown', 'x');
  expect(spy).not.toHaveBeenCalled();
  spy.mockResolvedValueOnce({ status: 'paid', amountMinor: 2500, currency: 'BND' });
  expect(await get(row().ref, 'x')).toEqual(unknown);
  expect(spy).toHaveBeenCalledExactlyOnceWith(row().ref);
  // Only billing_apply_event can log an event or issue a grant.
  expect(events()).toEqual([]);
  expect(d.service.rpc.mock.calls.map(([name]) => name)).toEqual([
    'billing_checkout',
    'billing_attach',
    'billing_pending',
    'billing_pending',
  ]);
  // The original abandon fixture reports pending again.
  expect(await get(row().ref, row().indicator)).toEqual(unknown);
  expect(spy).toHaveBeenCalledTimes(2);
  expect(events()).toEqual([]);
  spy.mockResolvedValue({ status: 'paid', amountMinor: 1, currency: 'BND' });
  expect(await get(row().ref, row().indicator)).toEqual(unknown);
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
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { d } = setup('refuse-void');
  await checkout(post({}), d);
  expect(await (await refund(post({ id: 'one', voidOrder: true }), d)).json()).toEqual({
    hint: 'void_window_closed',
  });
  expect(log).toHaveBeenCalledWith('billing_error', 'void_window_closed', 'Billing request failed');
  log.mockRestore();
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

it('logs reconciliation diagnostics without copying upstream bodies or secrets', async () => {
  const { d } = setup();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    d.service.rpc.mockImplementation(async (name) => ({
      data: name === 'billing_pending' ? [{ ref: 'one' }] : [{ id: 'one' }],
    }));
    d.adapter.fetchStatus = async () => {
      throw { code: 'P0001', hint: 'sensitive', message: 'private payload' };
    };
    d.resend = true;
    d.fetch = async () => {
      throw Error('private mail');
    };
    expect(await (await reconcile(post({}), d)).json()).toEqual({ failed: 2 });
    expect(log.mock.calls).toEqual([
      ['P0001', 'billing_unavailable', 'Order reconciliation failed'],
      ['billing_error', 'billing_unavailable', 'Receipt or reminder failed'],
    ]);
  } finally {
    log.mockRestore();
  }
});

it('sets the organisation country first, from the signed-in caller, only when the request carries one', async () => {
  const withCountry = setup();
  await checkout(post({ org: 'org', sku: 'annual', name: 'A', country: 'BN' }), withCountry.d);
  const names = withCountry.d.service.rpc.mock.calls.map(([n]) => n);
  expect(names.slice(0, 2)).toEqual(['billing_set_country', 'billing_checkout']);
  expect(withCountry.d.service.rpc.mock.calls[0][1]).toEqual({
    p_actor: 'user',
    p_org: 'org',
    p_country: 'BN',
  });
  const without = setup();
  await checkout(post({ org: 'org', sku: 'annual', name: 'A' }), without.d);
  expect(without.d.service.rpc.mock.calls.map(([n]) => n)).not.toContain('billing_set_country');
});
