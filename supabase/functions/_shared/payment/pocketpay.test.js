// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { pocketPayAdapter, centsFromDecimal } from './pocketpay.js';
import { handleRequest as callback } from '../../billing-callback/handler.js';

const KEY = 'KEY-SECRET-123';
const SALT = 'SALT-SECRET-456';
const CB = 'https://fn.example.test/billing-callback';
const reply = (code, body) => ({ status: code, text: async () => body });
function make(routes, env = 'test') {
  const calls = [];
  const fetch = vi.fn(async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ url, path, body: init.body });
    const r = routes[path];
    if (!r) throw Error('unexpected ' + path);
    return typeof r === 'function' ? r(init.body) : r;
  });
  return {
    calls,
    adapter: pocketPayAdapter({ env, apiKey: KEY, salt: SALT, callbackUrl: CB, fetch }),
  };
}
const happy = {
  '/payments/getNewOrderId': reply(200, '{"new_id":123456789012345678}'),
  '/payments/hash': reply(200, '{"hashed_data":"abc"}'),
  '/payments/create': reply(
    200,
    '{"payment_url":"https://pocket-pay-test.threeg.asia/?tx_id=1","success_indicator":"IND","order_ref":"64757","qr":"QR"}',
  ),
};
const input = {
  orderId: 'ours',
  amountMinor: 2500,
  currency: 'BND',
  description: 'annual',
  returnUrl: 'https://example.test/app/#/billing',
};

it('refuses unknown env, missing secrets and an http callback in live', () => {
  const base = { apiKey: KEY, salt: SALT, callbackUrl: CB };
  expect(() => pocketPayAdapter({ ...base, env: 'x' })).toThrow('disabled');
  expect(() => pocketPayAdapter({ ...base, env: 'test', salt: '' })).toThrow('not_configured');
  expect(() => pocketPayAdapter({ ...base, env: 'live', callbackUrl: 'http://x' })).toThrow(
    'not_configured',
  );
});
it('runs the three-call flow in cents with an exact 18-digit order id and stores the indicator', async () => {
  const { adapter, calls } = make(happy);
  const out = await adapter.createCheckout(input);
  expect(calls.map((c) => c.path)).toEqual([
    '/payments/getNewOrderId',
    '/payments/hash',
    '/payments/create',
  ]);
  expect(out.providerRef).toBe('123456789012345678');
  expect(out.successIndicator).toBe('IND');
  expect(out.redirectUrl).toMatch(/^https:\/\/pocket-pay-test\.threeg\.asia\//);
  for (const c of calls.slice(1)) {
    expect(c.body).toContain('"order_id":123456789012345678');
    expect(c.body).toContain('"subamount_1":2500');
    expect(c.body).toContain('"discount":0');
  }
  expect(calls[2].body).toContain('"hashed_data":"abc"');
  expect(calls[2].body).toContain('order=ours');
  expect(calls[2].body).toContain('"callback_url":"' + CB + '"');
});
it('refuses a 19-digit order id instead of truncating it', async () => {
  const { adapter } = make({
    '/payments/getNewOrderId': reply(200, '{"new_id":1234567890123456789}'),
  });
  await expect(adapter.createCheckout(input)).rejects.toThrow('provider_error');
});
it('does not follow redirects and sets a timeout', async () => {
  const { adapter } = make(happy);
  const seen = [];
  const a = pocketPayAdapter({
    env: 'test',
    apiKey: KEY,
    salt: SALT,
    callbackUrl: CB,
    fetch: async (u, init) => {
      seen.push(init);
      return reply(500, '');
    },
  });
  await a.fetchStatus('1').catch(() => {});
  expect(seen[0].redirect).toBe('manual');
  expect(seen[0].signal).toBeDefined();
  expect(adapter.id).toBe('pocketpay');
});
it('rejects a non-BND currency and a payment url on another host', async () => {
  const { adapter } = make(happy);
  await expect(adapter.createCheckout({ ...input, currency: 'USD' })).rejects.toThrow();
  const bad = make({
    ...happy,
    '/payments/create': reply(200, '{"payment_url":"https://evil.test/","success_indicator":"I"}'),
  });
  await expect(bad.adapter.createCheckout(input)).rejects.toThrow('provider_error');
});
it('accepts the sandbox payment page host (payv2) and nothing else', async () => {
  const page = (url) =>
    make({
      ...happy,
      '/payments/create': reply(200, JSON.stringify({ payment_url: url, success_indicator: 'I' })),
    });
  await expect(
    page('https://payv2.threeg.asia/pay?x=1').adapter.createCheckout(input),
  ).resolves.toMatchObject({ redirectUrl: 'https://payv2.threeg.asia/pay?x=1' });
  for (const bad of [
    'https://payv2.threeg.asia.evil.test/',
    'http://payv2.threeg.asia/',
    'https://evil.test/payv2.threeg.asia/',
  ])
    await expect(page(bad).adapter.createCheckout(input)).rejects.toThrow('provider_error');
});
it('never leaks the key, salt or response text in errors', async () => {
  const { adapter } = make({
    '/payments/getNewOrderId': reply(500, 'api_key=' + KEY + ' salt=' + SALT),
  });
  const e = await adapter.createCheckout(input).catch((x) => x);
  expect(String(e.message) + String(e.stack)).not.toMatch(/SECRET/);
  const down = pocketPayAdapter({
    env: 'test',
    apiKey: KEY,
    salt: SALT,
    callbackUrl: CB,
    fetch: async () => {
      throw Error('dns ' + KEY);
    },
  });
  const e2 = await down.fetchStatus('12').catch((x) => x);
  expect(e2.message).toBe('provider_unreachable');
});
it('parseReturn is pure, lenient and verifies nothing', () => {
  const { adapter } = make({});
  expect(adapter.parseReturn(null)).toEqual({ providerRef: '', message: '', successIndicator: '' });
  expect(
    adapter.parseReturn(new URLSearchParams('OrderId=131&successIndicator=I&Message=Successful')),
  ).toEqual({ providerRef: '131', message: 'Successful', successIndicator: 'I' });
});
it.each([
  ['1.00', 100],
  ['25.5', 2550],
  ['25', 2500],
  ['0.05', 5],
])('reads the decimal amount %s as %i cents', (t, n) => expect(centsFromDecimal(t)).toBe(n));
it.each(['', '1.234', '-1', 'abc', '1e3', null])('refuses the amount %s', (t) =>
  expect(() => centsFromDecimal(t)).toThrow('provider_error'),
);
it('maps status: paid with amount, not paid and not found are pending, odd codes throw', async () => {
  const s = (r) => make({ '/payments/status': r }).adapter.fetchStatus('42');
  expect(await s(reply(200, '{"status_id":1,"final_amount":"25.00","order_ref":"9"}'))).toEqual({
    status: 'paid',
    amountMinor: 2500,
    currency: 'BND',
  });
  expect((await s(reply(200, '{"status_id":0,"final_amount":"25.00"}'))).status).toBe('pending');
  expect((await s(reply(211, '{}'))).status).toBe('pending');
  await expect(s(reply(500, ''))).rejects.toThrow('provider_error');
  await expect(s(reply(200, 'not json'))).rejects.toThrow('provider_error');
  await expect(s(reply(200, '{"status_id":7}'))).rejects.toThrow('provider_error');
  expect((await s(reply(200, '{"status_id":"1","final_amount":"1.00"}'))).status).toBe('paid');
  await expect(make({}).adapter.fetchStatus('4x')).rejects.toThrow('provider_error');
});
it('void looks up the order ref, calls voidV3 and maps 411 to void_window_closed', async () => {
  const status = reply(200, '{"status_id":1,"final_amount":"25.00","order_ref":"64757"}');
  const ok = make({ '/payments/status': status, '/payments/voidV3': reply(200, '{}') });
  expect(await ok.adapter.void({ providerRef: '42', idempotencyKey: 'void:1' })).toEqual({
    status: 'voided',
  });
  expect(ok.calls[1].body).toContain('"order_ref":"64757"');
  const late = make({ '/payments/status': status, '/payments/voidV3': reply(411, '{}') });
  await expect(late.adapter.void({ providerRef: '42' })).rejects.toThrow('void_window_closed');
  const other = make({ '/payments/status': status, '/payments/voidV3': reply(402, '{}') });
  await expect(other.adapter.void({ providerRef: '42' })).rejects.toThrow('provider_error');
  const unpaid = make({ '/payments/status': reply(200, '{"status_id":0}') });
  await expect(unpaid.adapter.void({ providerRef: '42' })).rejects.toThrow('provider_error');
});
it('callback: wrong indicator never grants, right indicator needs paid status and amount flows to apply', async () => {
  const { adapter } = make({
    '/payments/status': reply(200, '{"status_id":1,"final_amount":"25.00","order_ref":"9"}'),
  });
  const row = { id: 'one', ref: '42', indicator: 'RIGHT', created: new Date().toISOString() };
  const rpc = vi.fn(async (name) => ({ data: name === 'billing_pending' ? [row] : [] }));
  const d = { service: { rpc }, billing: 'https://x.test/#/billing', adapter };
  const get = (ind) =>
    callback(new Request('https://x.test/?OrderId=42&successIndicator=' + ind), d);
  expect((await get('WRONG')).status).toBe(302);
  expect(rpc.mock.calls.filter(([n]) => n === 'billing_apply_event')).toHaveLength(0);
  await get('RIGHT');
  const applied = rpc.mock.calls.filter(([n]) => n === 'billing_apply_event');
  expect(applied).toHaveLength(1);
  expect(applied[0][1]).toMatchObject({
    p_id: 'one',
    p_kind: 'paid',
    p_minor: 2500,
    p_currency: 'BND',
  });
});

it('callback: a server POST (JSON, form or query) grants once, a forged or malformed one never does', async () => {
  const { adapter } = make({
    '/payments/status': reply(200, '{"status_id":1,"final_amount":"25.00","order_ref":"9"}'),
  });
  const row = { id: 'one', ref: '42', indicator: 'RIGHT', created: new Date().toISOString() };
  const rpc = vi.fn(async (name) => ({ data: name === 'billing_pending' ? [row] : [] }));
  const d = { service: { rpc }, billing: 'https://x.test/#/billing', adapter };
  const applied = () => rpc.mock.calls.filter(([n]) => n === 'billing_apply_event').length;
  const post = (body, type, url = 'https://x.test/') =>
    callback(new Request(url, { method: 'POST', body, headers: { 'content-type': type } }), d);

  const forged = await post('{"OrderId":"42","successIndicator":"WRONG"}', 'application/json');
  expect(forged.status).toBe(200);
  expect(applied()).toBe(0);
  for (const bad of ['not json{', '[1,2]', '', 'OrderId', '{"OrderId":{"a":1}}'])
    expect((await post(bad, 'application/json')).status).toBe(200);
  expect(applied()).toBe(0);

  const json = await post(
    '{"successIndicator":"RIGHT","Message":"Successful Payment","OrderId":42}',
    'application/json',
  );
  expect(json.status).toBe(200);
  expect(applied()).toBe(1);
  // Pocket may send the same callback again, and by another encoding: the database applies it once.
  await post('OrderId=42&successIndicator=RIGHT', 'application/x-www-form-urlencoded');
  await post('', 'text/plain', 'https://x.test/?OrderId=42&successIndicator=RIGHT');
  const grants = rpc.mock.calls.filter(([n]) => n === 'billing_apply_event');
  expect(grants.length).toBeGreaterThanOrEqual(1);
  for (const g of grants) expect(g[1]).toMatchObject({ p_id: 'one', p_kind: 'paid' });
});
it('callback: an oversized body is refused before it is read, a bad method gets 405 and a browser GET still redirects', async () => {
  const { adapter } = make({});
  const rpc = vi.fn(async () => ({ data: [] }));
  const d = { service: { rpc }, billing: 'https://x.test/#/billing', adapter };
  const big = JSON.stringify({ OrderId: '42', pad: 'x'.repeat(10000) });
  const huge = await callback(
    new Request('https://x.test/', {
      method: 'POST',
      body: big,
      headers: { 'content-type': 'application/json' },
    }),
    d,
  );
  expect(huge.status).toBe(413);
  expect(rpc).not.toHaveBeenCalled();
  expect(
    (await callback(new Request('https://x.test/', { method: 'PUT', body: '{}' }), d)).status,
  ).toBe(405);
  const get = await callback(new Request('https://x.test/?OrderId=42'), d);
  expect(get.status).toBe(302);
  expect(get.headers.get('location')).toBe('https://x.test/#/billing');
});
