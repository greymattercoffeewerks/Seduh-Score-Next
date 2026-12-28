import { test, expect as baseExpect } from '@playwright/test';
import { createTenant, localStack, serviceRoleKey } from './support/tenants.js';

// The competition info page and the places bar, against the real app and local Supabase stack: the organiser fills the
// page, uploads the rules PDF and publishes; the event fills up; a visitor on a phone sees the full bar on the info page
// and the form, no Register link, and gets the briefing link only with a real reference.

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

test.describe('Competition info page and a full places bar', () => {
  let tenant;

  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('the organiser publishes it, it fills up, and a visitor sees it full', async ({
    page,
    browser,
  }) => {
    tenant = await createTenant({ label: 'info', live: false });
    const event = await tenant.createEvent({ format: 'cup_taster', name: `Info ${Date.now()}` });
    await signInAs(page, tenant);

    await page.goto(`/app/#/events/${event.id}/registration/setup`);
    await page.getByLabel('Registration is open').check();
    await page.getByLabel('Place limit').fill('2');
    await page.getByRole('button', { name: 'Save registration setup' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    await page.getByRole('link', { name: /Edit the info page/ }).click();
    await page.getByLabel('Show the info page').check();
    await page.getByLabel('Venue').fill('E2E Hall');
    await page.getByLabel('Briefing call link').fill('https://meet.example/e2e');
    await page.getByRole('button', { name: 'Save info page' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await page.getByLabel('Upload a PDF, up to 5 MB').setInputFiles({
      name: 'rules.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    });
    await expect(page.getByText('Uploaded.')).toBeVisible();
    await page.getByLabel('New update').fill('Doors open at 9.');
    await page.getByRole('button', { name: 'Post update' }).click();
    await expect(page.getByText('Posted.')).toBeVisible();

    const made = [];
    for (const n of [1, 2]) {
      made.push(
        await serviceRpc('submit_registration', {
          p_org_slug: tenant.slug,
          p_event_id: event.id,
          p_contact: {
            name: `Person ${n}`,
            email: `info-${n}@example.com`,
            phone: '+6737123456',
            country: 'BN',
            dob: '1990-01-01',
          },
          p_members: [],
          p_consent: true,
          p_website: '',
        }),
      );
    }

    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
    const visitor = await context.newPage();
    await visitor.goto(`/app/#/info/${tenant.slug}/${event.id}`);
    await expect(visitor.getByText('Every place is taken')).toBeVisible();
    await expect(visitor.locator('.places-marks i.is-taken')).toHaveCount(2);
    await expect(visitor.getByText('Registration is full.')).toBeVisible();
    await expect(visitor.getByRole('link', { name: 'Register', exact: true })).toHaveCount(0);
    await expect(visitor.getByText('E2E Hall')).toBeVisible();
    await expect(visitor.getByText('Doors open at 9.')).toBeVisible();
    const rules = await visitor.locator('.info-rules').getAttribute('href');
    expect((await visitor.request.get(rules)).status()).toBe(200);
    await expect(visitor.locator('.app-shell-root')).toBeHidden();

    const reference = visitor.getByLabel('Registered? Your reference number');
    await reference.fill('SS-0000-0000');
    await visitor.getByRole('button', { name: 'Show the link' }).click();
    await expect(visitor.getByText('No registration found')).toBeVisible();
    await reference.fill(made[0].reference);
    await visitor.getByRole('button', { name: 'Show the link' }).click();
    await expect(visitor.getByRole('link', { name: /Open the briefing call/ })).toHaveAttribute(
      'href',
      'https://meet.example/e2e',
    );
    const overflows = () =>
      visitor.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(await overflows()).toBe(false);

    await visitor.goto(`/app/#/register/${tenant.slug}/${event.id}`);
    await expect(visitor.getByRole('heading', { name: /^Info / })).toBeVisible();
    await expect(visitor.locator('.places-marks i.is-taken')).toHaveCount(2);
    await expect(visitor.getByRole('button', { name: /^Register/ })).toHaveCount(0);
    expect(await overflows()).toBe(false);
    await context.close();
  });
});
