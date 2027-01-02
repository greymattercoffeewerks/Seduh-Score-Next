import { test, expect } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { localStack, serviceRoleKey } from './support/tenants.js';
import { createPlatformAdmin, removePlatformAdmin, sqlAsOwner } from './support/admins.js';
import { signIn, enrol } from './support/adminUi.js';
import { openRail } from './support/adminRail.js';
import { handleRequest } from '../../supabase/functions/org-signup/handler.js';

test.use({ viewport: { width: 360, height: 800 } });
test('verified request, owner decision, recovery and checklist', async ({ page }) => {
  test.setTimeout(120000);
  const { api, anonKey } = localStack();
  const auth = { persistSession: false, autoRefreshToken: false };
  const service = createClient(api, serviceRoleKey(), { auth });
  const admin = await createPlatformAdmin('signup');
  const slug = 'sample-' + Date.now();
  const messages = [];
  try {
    sqlAsOwner(`insert into app.org_signup_owner(user_id) values('${admin.userId}')`);
    await page.addInitScript(() => {
      let onVerified;
      window.turnstile = {
        render: (_, o) => {
          onVerified = o.callback;
          onVerified('fake-send');
        },
        reset: () => onVerified('fake-submit'),
      };
    });
    // Exercise the real handler against local Auth and PostgREST. Only external delivery and CAPTCHA are fake.
    await page.route('**/functions/v1/org-signup', async (route) => {
      const req = route.request();
      const caller = createClient(api, anonKey, {
        auth,
        global: { headers: { Authorization: req.headers().authorization } },
      });
      const answer = await handleRequest(
        new Request(req.url(), { method: req.method(), body: req.postData() }),
        {
          service,
          caller,
          turnstileSecret: 'fake',
          resend: 'fake',
          fetch: async (url, init) => {
            if (url.includes('resend.com')) messages.push(JSON.parse(init.body).text);
            return Response.json({ success: true });
          },
        },
      );
      await route.fulfill({
        status: answer.status,
        headers: Object.fromEntries(answer.headers),
        body: await answer.text(),
      });
    });
    await page.goto('/start/');
    // The short form: email and robot check, then a code, then name, address and one tick. Instant sign-up is
    // OFF here (the switch ships off), so the request is queued for the owner exactly as before.
    await page.locator('[name="email"]').fill(slug + '@example.test');
    await page.getByText('Email me a code').click();
    await expect(page.locator('[name=code]')).toBeVisible();
    await page.locator('[name=code]').fill(messages[0].match(/\d{6}/)[0]);
    await page.locator('[name="org_name"]').fill(slug);
    await page.locator('[name="slug"]').fill(slug);
    await page.getByLabel('I am 18').check();
    await page.getByText('Create my organisation').click();
    await expect(page.getByText(/We will review your request/)).toBeVisible();
    await signIn(page, admin);
    await enrol(page);
    await openRail(page);
    await page.locator('nav a[href="#/requests"]').click();
    const card = page.locator('details').filter({ hasText: slug });
    await card.locator('summary').click();
    await card.getByText('Approve', { exact: true }).click();
    await expect(page.getByText('Approved. Email sent.')).toBeVisible();
    const link = messages.at(-1).match(/https?:\/\/\S+/)[0];
    const response = await fetch(link, { redirect: 'manual' });
    await page.goto('/app/' + new URL(response.headers.get('location')).hash);
    await page.getByRole('button', { name: 'Set a new password' }).click();
    await page.getByLabel('New password', { exact: true }).fill('fake-example-password-123');
    await page.getByLabel('Confirm password').fill('fake-example-password-123');
    await page.getByRole('button', { name: 'Save password' }).click();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Make your first event')).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(page.getByText('Make your first event')).toHaveCount(0);
  } finally {
    sqlAsOwner(`delete from app.org_signup_owner where user_id='${admin.userId}'`);
    removePlatformAdmin(admin);
  }
});
