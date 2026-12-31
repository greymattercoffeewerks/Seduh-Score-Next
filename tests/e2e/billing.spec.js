import { test, expect } from '@playwright/test';
import { fakeAdapter } from '../../supabase/functions/_shared/payment/fake.js';
import { handleRequest as checkout } from '../../supabase/functions/billing-checkout/handler.js';
import { handleRequest as refund } from '../../supabase/functions/billing-refund/handler.js';
import { handleRequest as reconcile } from '../../supabase/functions/billing-reconcile/handler.js';

// Drive the real screens and Edge handlers. Only the PostgREST boundary is
// simulated here. 115 runs the transaction and its invariants in Postgres.
for (const [mode, perEvent, action] of [
  ['double', true, 'void'],
  ['success', false, 'manual'],
  ['late', false],
  ['abandon', false],
  ['failure', false],
]) {
  test('Billing ' + mode, async ({ page, baseURL }) => {
    const billing = baseURL + '/app/#/billing';
    const prices = { annual: 50000, annual_founding: 40000, per_event: 2500 };
    const db = {
      billing_orders: [],
      events: [{ id: 'event', name: 'Open Cup', event_date: '2027-01-01', is_test: true }],
      entitlement_grants: [],
    };
    let row, order, reserved;
    const rpc = async (name, args) => {
      switch (name) {
        case 'billing_checkout':
          expect(args).not.toHaveProperty('p_minor');
          reserved = !!args.p_code;
          order = {
            id: 'one',
            sku: args.p_sku,
            amount_minor: prices[args.p_sku],
            is_test: true,
            created_at: new Date().toISOString(),
            status: 'awaiting_payment',
          };
          db.billing_orders.push(order);
          return {
            data: {
              orderId: order.id,
              amountMinor: order.amount_minor,
              currency: 'BND',
              idempotencyKey: 'one',
            },
          };
        case 'billing_attach':
          row = {
            id: order.id,
            ref: args.p_ref,
            indicator: args.p_indicator,
            created: new Date(0).toISOString(),
          };
          break;
        case 'billing_pending':
          return { data: [row] };
        case 'billing_apply_event':
          if (order.status === 'awaiting_payment') {
            order.status = args.p_kind;
            reserved = false;
            if (order.status === 'paid') {
              order.receipt_no = 1;
              order.receipt = {
                from: order.created_at,
                until: '2030-01-01',
                name: 'Example',
                organisation: 'Example',
                seller: 'Test seller',
              };
              db.entitlement_grants.push({
                tier: args.p_kind === 'paid' && perEvent ? 'per_event' : 'annual',
                valid_from: '2020-01-01',
                is_test: true,
              });
            }
          }
          break;
        case 'billing_mail':
          return { data: [] };
        case 'admin_billing_refund':
          if (args.p_void) return { data: { ref: row.ref } };
          expect(args.p_ref).toBe('manual-1');
          order.status = 'refunded';
          break;
        case 'billing_finish_void':
          expect(args.p_ok).toBe(true);
          order.status = 'refunded';
          break;
        default:
          throw Error(name);
      }
      return { data: {} };
    };
    const d = {
      service: { rpc },
      caller: { auth: { getUser: async () => ({ data: { user: { id: 'buyer' } } }) }, rpc },
      billing,
      mode,
      adapter: fakeAdapter({ env: 'test', mode }),
    };
    await page.exposeFunction('readRows', (key) => db[key]);
    await page.exposeFunction('operator', () => ({
      data: [
        {
          ...order,
          minor: order.amount_minor,
          net: order.amount_minor * 0.97,
          remaining: order.amount_minor,
          organisation: 'Example',
          test: true,
        },
      ],
    }));
    await page.exposeFunction('edge', async (name, body) => {
      expect(body).not.toHaveProperty('amountMinor');
      const response = await (name === 'billing-checkout' ? checkout : refund)(
        new Request(baseURL, { method: 'POST', body: JSON.stringify(body) }),
        d,
      );
      return { data: await response.json() };
    });
    await page.route('**/api/fx', (route) => route.fulfill({ json: { usdPerBnd: 0.78 } }));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/app/');
    await page.evaluate(async (catalogue) => {
      document.body.replaceChildren();
      const { mountBilling } = await import('/src/core/billing/screen.js');
      const client = {
        rpc: async () => ({
          data: Object.entries(catalogue).map(([sku, amount_minor]) => ({ sku, amount_minor })),
        }),
        from: (key) => ({
          select: () => ({
            eq: () => {
              const rows = window.readRows(key).then((data) => ({ data }));
              rows.order = () => rows;
              return rows;
            },
          }),
        }),
        functions: { invoke: (name, { body }) => window.edge(name, body) },
      };
      await mountBilling(document.body, {
        client,
        orgName: 'Example',
        orgId: 'org',
        testMode: true,
        navigate: () =>
          document.querySelector('.billing-screen button').dispatchEvent(new Event('click')),
      });
    }, prices);
    await expect(page.getByText(/about USD 20/)).toBeVisible();
    for (const width of [360, 1100])
      for (const surface of ['paper', 'stage']) {
        await page.setViewportSize({ width, height: 820 });
        await page.evaluate((s) => {
          document.documentElement.dataset.surface = s;
        }, surface);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        if (mode === 'double' && process.env.BILLING_SHOTS)
          await page.screenshot({
            path: process.env.BILLING_SHOTS + '/' + surface + width + '.png',
            fullPage: true,
          });
      }
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(page.locator('.billing-screen a')).toHaveCount(2);
    for (const link of await page.locator('.billing-screen a').all()) {
      expect((await link.boundingBox()).height).toBeGreaterThanOrEqual(44);
    }
    if (perEvent) await page.getByRole('combobox').first().selectOption('event');
    if (mode === 'abandon') await page.getByLabel(/Founding/).fill('example');
    await page.getByText(perEvent ? 'Buy Per-event' : 'Buy Annual').click();
    await expect(page.locator('.card').filter({ hasText: 'Checkout' })).toContainText('about USD');
    const confirm = page.getByText('Confirm test payment');
    if (mode === 'failure') {
      // Hold one request open to observe focus before a transport failure.
      await page.evaluate(() => {
        const original = window.edge;
        window.edge = () =>
          new Promise((resolve) => {
            window.failCheckout = () => {
              window.edge = original;
              resolve({ error: {} });
            };
          });
      });
      await confirm.click();
      await expect(page.getByRole('status')).toBeFocused();
      await page.evaluate(() => window.failCheckout());
      await expect(confirm).toBeFocused();
    }
    await confirm.click();
    if (mode === 'late' || mode === 'abandon') {
      await expect(page.getByText(/Pending, payment/)).toBeVisible();
      expect(reserved).toBe(mode === 'abandon');
      await reconcile(new Request(baseURL, { method: 'POST' }), {
        ...d,
        scheduled: true,
        adapter: fakeAdapter({ env: 'test', now: () => Date.now() + 90000000 }),
      });
      await page.getByText('Refresh').click();
    }
    if (mode === 'abandon' || mode === 'failure') {
      await expect(page.getByText(mode === 'failure' ? /failed/ : /expired/)).toBeVisible();
      expect(reserved).toBe(false);
      return;
    }
    const orderCard = page
      .locator('.card')
      .filter({ has: page.locator('summary').filter({ hasText: /Receipt 1/ }) });
    await expect(orderCard.locator('h2').first()).toHaveText(/^TEST · /);
    await expect(orderCard.locator('h2').first()).toBeVisible();
    await orderCard
      .locator('summary')
      .filter({ hasText: /Receipt 1/ })
      .click();
    await expect(orderCard.locator('.billing-receipt h2')).toHaveText(/TEST · Receipt 1/);
    await expect(orderCard.locator('.billing-receipt h2')).toBeVisible();
    expect(db.entitlement_grants).toHaveLength(1);
    if (!action) return;

    await page.evaluate(async () => {
      document.body.replaceChildren();
      const { mountBillingPanel } = await import('/src/admin/billingPanel.js');
      mountBillingPanel(document.body, { callAdmin: window.operator, callFunction: window.edge });
    });
    await page.locator('summary').click();
    if (action === 'manual') {
      await page.getByLabel(/Refund amount/).fill('500');
      await page.getByLabel('Portal date').fill('2026-12-16');
      await page.getByLabel('Portal reference').fill('manual-1');
    }
    await page
      .getByText(action === 'void' ? 'Cancel same-day payment' : 'Record manual refund')
      .click();
    await page
      .getByRole('button', {
        name: action === 'void' ? 'Yes, cancel the payment' : 'Record the refund',
        exact: true,
      })
      .click();
    await expect(page.locator('summary')).toContainText('refunded');
  });
}
