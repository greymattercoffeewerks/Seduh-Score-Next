import { el } from '../dom.js';
import { countryOptions } from '../country.js';
import { invokeEdgeFunction } from '../edgeFunction.js';
import { fetchUsdPerBnd } from './fxEstimate.js';
import { current, date, planName, price } from './plans.js';
import './screen.css';
const p = (text) => el('p', { text });
const title = (text) => el('h2', { text });
const card = (...nodes) => el('section', { className: 'card' }, nodes);
const link = (text, href) => el('a', { className: 'tap-target', text, attrs: { href } });
function button(text, fn, primary = false) {
  const b = el('button', {
    className: 'btn tap-target ' + (primary ? 'btn-primary' : 'btn-outline'),
    text,
  });
  b.onclick = fn;
  return b;
}
const field = (label, input) => el('label', { text: label, className: 'form-field' }, [input]);
function select(items) {
  return el(
    'select',
    { className: 'field-input' },
    items.map(([value, text]) => el('option', { text, attrs: { value } })),
  );
}
// The finished receipt number (0001-27BN, TEST-0001-27BN for a test payment); an order paid before numbers had a
// year and country shows its plain running number.
const receiptLabel = (o) => String(o.receipt_ref ?? o.receipt_no);
// A test number already says TEST, so the heading adds the marker only when the number does not.
const receiptTitle = (o) =>
  (o.is_test && !receiptLabel(o).startsWith('TEST') ? 'TEST · ' : '') +
  'Receipt ' +
  receiptLabel(o);
export function receipt(o, eventName) {
  const r = o.receipt;
  const rows = [
    ['Receipt number', receiptLabel(o)],
    ['Date paid', date(o.paid_at)],
    ['Plan', planName[o.sku]],
    ['Event', eventName],
    ['Covers', date(r.from) + ' to ' + date(new Date(Date.parse(r.until) - 1))],
    ['Organisation', r.organisation],
    ['Billed to', r.name],
    ['Seller', r.seller],
    ['Registration no.', r.registration],
    ['Status', o.status.replaceAll('_', ' ')],
  ].filter(([, v]) => v);
  const section = el('article', { className: 'billing-receipt' }, [
    ...(o.is_test
      ? [
          el('p', { className: 'billing-receipt-test' }, [
            el('strong', { text: 'TEST PAYMENT' }),
            el('span', { text: ' This is a rehearsal. No real money was taken.' }),
          ]),
        ]
      : []),
    title(receiptTitle(o)),
    el('div', { className: 'billing-receipt-amount' }, [
      el('span', { text: 'Amount paid' }),
      el('strong', { text: price(o) }),
    ]),
    el(
      'dl',
      { className: 'billing-receipt-rows' },
      rows.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]),
    ),
    button('Print receipt', () => {
      section.classList.add('printing');
      window.print();
      section.classList.remove('printing');
    }),
  ]);
  return el('details', {}, [
    el('summary', { className: 'tap-target', text: 'Receipt ' + receiptLabel(o) }),
    section,
  ]);
}
// Where checkout may send the browser: our own Billing page, or Pocket Pay's hosted payment page.
const POCKET_PAGES = [
  'https://pocket-pay-test.threeg.asia/',
  'https://pocket-pay.threeg.asia/',
  'https://payv2.threeg.asia/',
];
export const allowedRedirect = (url, origin = location.origin) =>
  typeof url === 'string' &&
  (url.startsWith(origin + '/app/#/billing') || POCKET_PAGES.some((h) => url.startsWith(h)));
export async function mountBilling(
  root,
  {
    orgId,
    orgName,
    client,
    signal,
    testMode = import.meta.env.DEV &&
      ['fake', 'pocketpay'].includes(import.meta.env.VITE_PAYMENT_PROVIDER),
    navigate = (url) => location.assign(url),
  },
) {
  const main = el('section', { className: 'screen-container billing-screen' });
  const status = el('p', { attrs: { role: 'status', tabindex: '-1' } });
  const content = el('div', { className: 'billing-stack' });
  const refresh = button('Refresh', load);
  main.append(
    el('h1', { text: 'Billing' }),
    p(orgName),
    status,
    refresh,
    content,
    link('Pay by transfer · confirmed within a day', '/contact/'),
  );
  root.replaceChildren(main);
  const rows = (table, columns) => client.from(table).select(columns).eq('org_id', orgId);
  async function load() {
    refresh.disabled = true;
    status.textContent = 'Checking plan…';
    try {
      const results = await Promise.all([
        client.rpc('public_billing_prices'),
        rows(
          'billing_orders',
          'id,sku,event_id,status,amount_minor,currency,paid_at,receipt_no,receipt_ref,receipt,is_test,created_at',
        ).order('created_at', { ascending: false }),
        rows('entitlement_grants', 'tier,event_id,valid_from,valid_until,revoked_at,is_test'),
        rows('events', 'id,name,event_date,is_test'),
      ]);
      if (signal?.aborted) return;
      if (results.some((r) => r.error || !Array.isArray(r.data))) throw Error();
      const [prices, orders, grants, events] = results.map((r) => r.data);
      // The receipt number carries the organisation's country and is written once, so an organisation that has none is
      // asked for it before its first payment. A failed or unreadable lookup asks nothing: the server still refuses a
      // checkout without a country and the screen then asks.
      let missingCountry = false;
      try {
        const own = await client.from('orgs').select('id,country_code').eq('id', orgId);
        missingCountry =
          Array.isArray(own?.data) && own.data.length === 1 && !own.data[0].country_code;
      } catch {
        missingCountry = false;
      }
      if (signal?.aborted) return;
      const active = current(grants);
      const eventName = (id) => events.find((e) => e.id === id)?.name;
      const pending = orders.some((o) => ['draft', 'awaiting_payment'].includes(o.status));
      status.textContent = pending ? 'Pending, payment not confirmed yet.' : '';
      const returned = new URLSearchParams(location.hash.split('?')[1]).get('order');
      orders.sort((a, b) => Number(b.id === returned) - Number(a.id === returned));
      const history = orders.map((o) =>
        card(
          title((o.is_test ? 'TEST · ' : '') + planName[o.sku]),
          p(
            [date(o.created_at), eventName(o.event_id), price(o), o.status.replaceAll('_', ' ')]
              .filter(Boolean)
              .join(' · '),
          ),
          ...(o.receipt ? [receipt(o, eventName(o.event_id))] : []),
        ),
      );
      const plans = el('div', { className: 'billing-plans' });
      const name = el('input', {
        className: 'field-input',
        attrs: { maxlength: 120, autocomplete: 'organization' },
      });
      name.value = orgName || '';
      const code = el('input', { className: 'field-input', attrs: { autocomplete: 'off' } });
      const event = select([
        ['', 'Choose a test event'],
        ...events
          .filter((e) => e.event_date && e.is_test)
          .map((e) => [e.id, e.name + ' · ' + e.event_date]),
      ]);
      const offset = select(
        [-2, -1, 0, -3, -4].map((n) => [
          n,
          n ? 'Start ' + -n + ' day' + (n === -1 ? '' : 's') + ' before' : 'Start on event day',
        ]),
      );
      const sku = () => (code.value.trim() ? 'annual_founding' : 'annual');
      const find = (s) => prices.find((r) => r.sku === s);
      let rate;
      const annual = p(''),
        single = p('');
      const update = () => {
        annual.textContent = price(find(sku()), rate);
        single.textContent = price(find('per_event'), rate);
      };
      code.oninput = update;
      update();
      void fetchUsdPerBnd().then((value) => {
        rate = value;
        update();
      });
      const country = select([
        ['', 'Choose a country'],
        ...countryOptions().map((c) => [c.iso, c.name]),
      ]);
      const feedback = el('p', { attrs: { role: 'alert' } });
      const review = el('div');
      for (const node of [name, code, event, offset])
        node.addEventListener('input', () => review.replaceChildren());
      function checkout(s) {
        const one = s === 'per_event';
        if (!name.value.trim() || !find(s) || (one && !event.value)) {
          feedback.textContent = 'Check the billing name, plan and event.';
          return;
        }
        const body = {
          org: orgId,
          sku: s,
          name: name.value.trim(),
          ...(one
            ? { event: event.value, offset: Number(offset.value) }
            : { code: code.value.trim() || null }),
        };
        feedback.textContent = '';
        const confirm = button(
          'Confirm test payment',
          async () => {
            if (missingCountry && !country.value) {
              feedback.textContent = 'Choose the organisation’s country.';
              country.focus();
              return;
            }
            if (missingCountry) body.country = country.value;
            for (const node of content.querySelectorAll('button,input,select'))
              node.disabled = true;
            refresh.disabled = true;
            const previousStatus = status.textContent;
            status.textContent = 'Starting checkout…';
            status.focus();
            const { data, error } = await invokeEdgeFunction(client, 'billing-checkout', body, {
              timeoutMs: 30000,
            });
            if (signal?.aborted) return;
            if (error?.hint === 'country_required') missingCountry = true;
            if (allowedRedirect(data?.redirectUrl)) {
              navigate(data.redirectUrl);
              return;
            }
            status.textContent = previousStatus;
            feedback.textContent =
              {
                event_already_covered: 'This event already has a window.',
                event_invalid: 'Choose a dated test event with a valid window.',
                code_unavailable: 'That founding code is unavailable.',
                checkout_pending: 'A checkout is already pending.',
                country_required:
                  'The organisation’s country is needed first. Press Buy again to choose it.',
                bad_country: 'Choose the organisation’s country from the list.',
              }[error?.hint] || 'Payment unconfirmed. Refresh before trying again.';
            refresh.disabled = false;
            for (const node of content.querySelectorAll('button,input,select'))
              node.disabled = false;
            if (error?.hint === 'country_required') review.replaceChildren();
            else confirm.focus();
          },
          true,
        );
        review.replaceChildren(
          card(
            title('TEST · Checkout'),
            p(body.name),
            p(planName[s]),
            ...(one ? [p(eventName(body.event)), p(offset.selectedOptions[0].textContent)] : []),
            p(price(find(s), rate)),
            p('No real charge. No automatic renewal.'),
            ...(missingCountry
              ? [
                  field('Organisation’s country', country),
                  p('It is printed in your receipt number and cannot be changed later.'),
                ]
              : []),
            confirm,
            button('Back', () => review.replaceChildren()),
          ),
        );
        confirm.focus();
      }
      plans.append(
        card(title('Community'), p('Free · up to 8 competitors and one open event.')),
        card(
          title('Per-event'),
          single,
          p('One event · five days'),
          ...(testMode
            ? [
                field('Event', event),
                link('Create an event', '#/events/new'),
                field('Five-day window', offset),
                button('Buy Per-event', () => checkout('per_event'), true),
              ]
            : []),
        ),
        card(
          title('Annual'),
          annual,
          p('365 days · Branding+ included. Renew manually.'),
          ...(testMode
            ? [
                field('Founding code (optional)', code),
                button(
                  active.some((g) => g.tier === 'annual') ? 'Renew Annual' : 'Buy Annual',
                  () => checkout(sku()),
                  true,
                ),
              ]
            : []),
        ),
      );
      content.replaceChildren(
        card(
          title('Current plan'),
          ...(active.length
            ? active.map((g) =>
                p(
                  [
                    g.is_test ? 'TEST' : null,
                    planName[g.tier],
                    eventName(g.event_id),
                    g.valid_until ? 'Ends ' + date(new Date(Date.parse(g.valid_until) - 1)) : null,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ),
              )
            : [p('Community')]),
        ),
        ...(testMode ? [title('TEST · No real charges'), field('Billing name', name)] : []),
        plans,
        review,
        feedback,
        title('Order history'),
        ...(history.length ? history : [p('No orders yet.')]),
      );
    } catch {
      status.textContent = 'Billing is unavailable. Connect and refresh.';
    } finally {
      refresh.disabled = false;
    }
  }
  await load();
}
