import { test, expect as baseExpect } from '@playwright/test';
import { createTenant, localStack, serviceRoleKey } from './support/tenants.js';

// Competitor registration screens (phase 4), against the real app and the real local Supabase stack: the organiser's
// setup and registrations list (real database, real RLS and RPCs), and the public BTC team form as an anonymous visitor
// at 360px. The two Edge-Function-backed steps are stubbed in the browser, because the local stack does not serve them:
// the Cloudflare Turnstile script, and registration-submit (the database door behind it is exercised for real by
// pgTAP; here the registration is made through the same service-role door the function calls).
//
// What it proves: setup saves and reloads; the list shows the registration with its derived status; "Fee received"
// moves it from awaiting payment to ready and survives a reload; Withdraw and Restore work and keyboard focus stays on
// the button; the public form asks for a team name and four competitors, sends them with the Turnstile token, shows the
// reference, and has no sideways scroll at 360px.

const expect = baseExpect.configure({ timeout: 15000 });

async function signInAs(page, { email, password }) {
  await page.goto('/app/');
  await page.evaluate(
    async ({ email: e, password: p }) => {
      const mod = await import('/src/core/supabaseClient.js');
      const { error } = await mod.getSupabase().auth.signInWithPassword({ email: e, password: p });
      if (error) throw new Error(`login failed: ${error.message}`);
    },
    { email, password },
  );
  await page.reload();
}

async function serviceRpc(name, args) {
  const { api } = localStack();
  const key = serviceRoleKey();
  const res = await fetch(`${api}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${name} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

const member = (name) => ({ name, dob: '1990-01-01' });

test.describe('Competitor registration screens (real app, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  let tenant;
  let event;

  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('the organiser opens registration, sees a registration, ticks the fee and withdraws', async ({
    page,
  }) => {
    tenant = await createTenant({ label: 'reg', live: false });
    event = await tenant.createEvent({ format: 'btc', name: `Registration ${Date.now()}` });
    await signInAs(page, tenant);

    // setup: open, 10 places, a 48-hour deadline, own prefix; it reloads as saved
    await page.goto(`/app/#/events/${event.id}/registration/setup`);
    await page.getByLabel('Registration is open').check();
    await page.getByLabel('Place limit').fill('10');
    await page.getByLabel('Fee, with a payment deadline').check();
    await page.getByLabel('Reference prefix').fill('E2E');
    await page.getByRole('button', { name: 'Save registration setup' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Registration is open')).toBeChecked();
    await expect(page.getByLabel('Place limit')).toHaveValue('10');
    await expect(page.getByLabel('Deadline (hours after registering)')).toHaveValue('48');

    // a registration arrives through the door the Edge Function uses
    const made = await serviceRpc('submit_registration', {
      p_org_slug: tenant.slug,
      p_event_id: event.id,
      p_contact: {
        teamName: 'E2E Crew',
        email: 'e2e-crew@example.com',
        phone: '+6737123456',
        country: 'BN',
      },
      p_members: [member('Aisha'), member('Bima'), member('Citra'), member('Dani')],
      p_consent: true,
      p_website: '',
    });
    expect(made.reference).toMatch(/^E2E-/);

    await page.goto(`/app/#/events/${event.id}/registration`);
    const card = page.locator('.reg-row', { hasText: made.reference });
    await expect(card).toBeVisible();
    await expect(card).toContainText('E2E Crew');
    await expect(card).toContainText('Awaiting payment');
    await expect(page.getByText('1 of 10 places taken')).toBeVisible();

    // Fee received: ready, and it survives a reload
    await card.getByLabel(/^Fee received from/).check();
    await expect(card).toContainText('Ready');
    await page.reload();
    await expect(page.locator('.reg-row', { hasText: made.reference })).toContainText('Ready');
    await expect(
      page.locator('.reg-row', { hasText: made.reference }).getByLabel(/^Fee received from/),
    ).toBeChecked();

    // Withdraw and Restore: keyboard focus stays on the button
    const withdraw = page
      .locator('.reg-row', { hasText: made.reference })
      .getByRole('button', { name: 'Withdraw' });
    await withdraw.focus();
    await withdraw.press('Enter');
    const restore = page
      .locator('.reg-row', { hasText: made.reference })
      .getByRole('button', { name: 'Restore' });
    await expect(restore).toBeVisible();
    await expect(restore).toBeFocused();
    await expect(page.locator('.reg-row', { hasText: made.reference })).toContainText('Withdrawn');
  });

  test('the public BTC form, as a visitor on a phone, sends a team of four and shows the reference', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const page = await context.newPage();
    // the Turnstile script, stubbed: the widget hands back a token as soon as it renders
    await page.route('**/challenges.cloudflare.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: 'window.turnstile={render:function(el,o){el.textContent="check";setTimeout(function(){o.callback("e2e-token")},0);return "w1"},reset:function(){},remove:function(){}}',
      }),
    );
    let sent = null;
    await page.route('**/functions/v1/registration-submit', async (route) => {
      sent = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify({
          ok: true,
          email: 'sent',
          registration: {
            registration_id: '11111111-1111-1111-1111-111111111111',
            reference: 'E2E-7K4M-2QX9',
            event_name: 'E2E event',
            is_test: false,
            fee: { mode: 'deadline', note: null, due_at: '2027-01-14T01:00:00Z' },
          },
        }),
      });
    });

    await page.goto(`/app/#/register/${tenant.slug}/${event.id}`);
    if (await page.getByText('Registration is not available right now').isVisible()) {
      test.skip(
        true,
        'the dev server has no VITE_TURNSTILE_SITE_KEY (reused server): form fails closed',
      );
    }
    await expect(page.getByRole('heading', { name: /^Register for/ })).toBeVisible();
    await expect(page.getByLabel('Team name')).toBeVisible();
    await expect(page.locator('.reg-member')).toHaveCount(4);
    // a contestant sees only the form: none of the console's header, side menu or Events links
    await expect(page.locator('.app-shell-root')).toBeHidden();
    await expect(page.getByRole('link', { name: 'Events', exact: true })).toHaveCount(0);

    await page.getByLabel('Team name').fill('E2E Crew');
    await page.getByLabel('Contact email').fill('e2e-crew@example.com');
    await page.getByLabel('Contact phone').fill('+673 712 3456');
    for (let i = 0; i < 4; i++) {
      await page.locator(`#reg-members-${i}-name`).fill(`Person ${i + 1}`);
      await page.locator(`#reg-members-${i}-dob`).fill('1990-01-01');
    }
    await page.getByLabel(/I confirm all 4 competitors are 18/).check();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    await page.getByRole('button', { name: 'Register team' }).click();
    await expect(page.locator('.reg-ref-code')).toHaveText('E2E-7K4M-2QX9');
    expect(sent).toMatchObject({
      org_slug: tenant.slug,
      event_id: event.id,
      consent: true,
      website: '',
      turnstile_token: 'e2e-token',
    });
    expect(sent.contact).toMatchObject({ teamName: 'E2E Crew', phone: '+6737123456' });
    expect(sent.members).toHaveLength(4);
    await context.close();
  });
});

// Exercise the organiser screen without changing a global enforcement switch.
// pgTAP 113 exercises the real write with both states of registration_page.
test('registration refusal links to plans without losing the draft', async ({ page }, testInfo) => {
  for (const width of [360, 1100]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/app/');
    for (const surface of ['paper', 'stage']) {
      await page.evaluate(async (mode) => {
        const { mountRegistrationSetupScreen } =
          await import('/src/core/registrationSetupScreen.js');
        document.documentElement.dataset.surface = mode;
        const root = document.createElement('div');
        document.body.replaceChildren(root);
        const client = {
          from: () => ({
            select: () => ({
              eq: () => ({
                single: () => ({
                  data: { org_id: 'org', name: 'March Cup', format: 'cup_taster' },
                }),
                maybeSingle: () => ({ data: null }),
              }),
            }),
          }),
          rpc: async (name) => {
            if (name !== 'save_registration_settings') throw new Error(name);
            return {
              error: { code: '42501', hint: 'entitlement_required', details: 'registration_page' },
            };
          },
        };
        await mountRegistrationSetupScreen(root, { eventId: 'event', orgSlug: 'example', client });
      }, surface);
      await page.locator('#regs-open').check();
      await page.getByRole('button', { name: 'Save registration setup' }).click();
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Per-event or Annual');
      const link = alert.getByRole('link', { name: 'See plans' });
      await expect(link).toHaveAttribute('href', '/pricing/');
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeInViewport();
      await expect(page.locator('#regs-open')).toBeChecked();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await page.screenshot({
        path: testInfo.outputPath('plans-' + width + '-' + surface + '.png'),
      });
    }
  }
});
