// Pocket Pay adapter (interface v2), written from "Pocket Pay API" 1.0.6 (ThreeG Media).
// Facts that shape this file:
//  - api_key and salt travel in each JSON body, so request bodies are never logged and
//    error messages here are fixed strings that carry no body, URL or response text.
//  - The order id is a provider-issued integer (up to 18 digits). It is the callback's
//    OrderId and the /payments/status key, so it is our providerRef. It is kept as a digit
//    string and written into the body as a raw integer, because 18 digits exceed a JS number.
//  - Amounts are whole cents (minor units). The merchant account currency is BND.
//  - The callback GET is unsigned. This adapter only reads it. Trust comes from fetchStatus.
//  - There is no refund endpoint. void() is the same-day cancel only (voidV3).
import { providerUnits } from './fake.js';

const HOSTS = {
  test: 'https://pocket-pay-test.threeg.asia',
  live: 'https://pocket-pay.threeg.asia',
};
// Pocket's hosted payment page is on its own host (seen in the sandbox: payv2.threeg.asia), not the API host.
const PAYMENT_PAGE = 'https://payv2.threeg.asia/';
const CURRENCY = 'BND';
const ID = /^\d{1,18}$/;

function fail(code) {
  return Error(code);
}
// "12.34" -> 1234. Integer maths on the digits so no float can shift a cent.
export function centsFromDecimal(text) {
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(text ?? '').trim());
  if (!m) throw fail('provider_error');
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
}

export function pocketPayAdapter({
  env,
  apiKey,
  salt,
  callbackUrl,
  fetch: doFetch = fetch,
  now = Date.now,
}) {
  if (!HOSTS[env]) throw fail('disabled');
  if (!apiKey || !salt || !callbackUrl) throw fail('not_configured');
  if (env === 'live' && !callbackUrl.startsWith('https://')) throw fail('not_configured');
  const host = HOSTS[env];

  // `raw.order_id` is written into the body as an unquoted integer (18 digits exceed a JS number).
  async function call(path, body, raw = {}) {
    let json = JSON.stringify({ api_key: apiKey, salt, ...body });
    if (raw.order_id !== undefined) {
      if (!ID.test(raw.order_id)) throw fail('provider_error');
      json = json.replace('"__ID__"', raw.order_id);
    }
    let res;
    try {
      res = await doFetch(host + path, {
        method: 'POST',
        redirect: 'manual', // a redirect would re-send the key and salt elsewhere
        signal: AbortSignal.timeout(10000),
        headers: { 'Content-Type': 'application/json' },
        body: json,
      });
    } catch {
      throw fail('provider_unreachable');
    }
    let text = '';
    try {
      text = await res.text();
    } catch {
      /* an empty body is handled by the caller */
    }
    return { code: res.status, text };
  }
  const withId = (body) => ({ ...body, order_id: '__ID__' });
  const idOf = (text) => {
    const m = /"new_id"\s*:\s*"?(\d{1,18})(?!\d)/.exec(text);
    if (!m) throw fail('provider_error');
    return m[1];
  };
  const field = (text, name) => {
    try {
      return JSON.parse(text)?.[name];
    } catch {
      return undefined;
    }
  };
  async function status(ref) {
    if (!ID.test(String(ref))) throw fail('provider_error');
    const { code, text } = await call('/payments/status', withId({}), { order_id: String(ref) });
    if (code === 211) return { notFound: true };
    if (code !== 200) throw fail('provider_error');
    // An unreadable answer throws so reconcile retries; it must never look like "unpaid".
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw fail('provider_error');
    }
    const flag = Number(parsed?.status_id);
    if (flag !== 0 && flag !== 1) throw fail('provider_error');
    return { paid: flag === 1, amount: parsed.final_amount, orderRef: parsed.order_ref };
  }

  return {
    id: 'pocketpay',
    async createCheckout({ amountMinor, currency, description, returnUrl, orderId }) {
      if (currency !== CURRENCY) throw fail('invalid_amount');
      const cents = providerUnits(amountMinor, currency);
      const issued = await call('/payments/getNewOrderId', {});
      if (issued.code !== 200) throw fail('provider_error');
      const providerRef = idOf(issued.text);
      const fields = {
        subamount_1: cents,
        subamount_1_label: 'Seduh Score',
        order_info: String(description || 'Seduh Score').slice(0, 100),
        order_desc: 'Description',
        return_url:
          returnUrl +
          (returnUrl.includes('#') ? '?' : '#/billing?') +
          'order=' +
          encodeURIComponent(orderId),
        callback_url: callbackUrl,
        discount: 0,
      };
      const raw = { order_id: providerRef };
      const hash = await call('/payments/hash', withId(fields), raw);
      const hashed = hash.code === 200 ? field(hash.text, 'hashed_data') : null;
      if (typeof hashed !== 'string' || !hashed) throw fail('provider_error');
      const created = await call(
        '/payments/create',
        withId({
          ...fields,
          hashed_data: hashed,
          subamount_2: 0,
          subamount_3: 0,
          subamount_4: 0,
          subamount_5: 0,
        }),
        raw,
      );
      const url = created.code === 200 ? field(created.text, 'payment_url') : null;
      const indicator = created.code === 200 ? field(created.text, 'success_indicator') : null;
      if (
        typeof url !== 'string' ||
        !(url.startsWith(host + '/') || url.startsWith(PAYMENT_PAGE)) ||
        typeof indicator !== 'string' ||
        !indicator
      )
        throw fail('provider_error');
      return {
        providerRef,
        redirectUrl: url,
        qr: field(created.text, 'qr') ?? undefined,
        expiresAt: new Date(now() + 86400000).toISOString(),
        successIndicator: indicator,
      };
    },
    // Pure and lenient: it reads the unsigned query and verifies nothing.
    parseReturn(query) {
      const read = (k) => {
        try {
          return String(query?.get(k) ?? '');
        } catch {
          return '';
        }
      };
      return {
        providerRef: read('OrderId'),
        message: read('Message'),
        successIndicator: read('successIndicator'),
      };
    },
    // The trust anchor. Pocket reports only Paid or Not Paid, so unpaid is 'pending'
    // and reconcile expires it after 24 hours.
    async fetchStatus(ref) {
      const s = await status(ref);
      if (s.notFound || !s.paid) return { status: 'pending', amountMinor: 0, currency: CURRENCY };
      return { status: 'paid', amountMinor: centsFromDecimal(s.amount), currency: CURRENCY };
    },
    async void({ providerRef, idempotencyKey }) {
      const s = await status(providerRef);
      if (s.notFound || !s.paid || !s.orderRef) throw fail('provider_error');
      const { code } = await call('/payments/voidV3', {
        order_ref: String(s.orderRef),
        admin_name: 'Seduh Score',
        reason: String(idempotencyKey || 'void').slice(0, 100),
      });
      if (code === 411) throw fail('void_window_closed');
      if (code !== 200) throw fail('provider_error');
      return { status: 'voided' };
    },
  };
}
