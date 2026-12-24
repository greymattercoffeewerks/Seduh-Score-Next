import { test, expect } from '@playwright/test';
import { createTenant, localStack } from './support/tenants.js';

// D-PW1: password recovery for the organiser console, end to end against the real app, the real local Auth
// server and the local stack's mail catcher (Mailpit, `[local_smtp]` in supabase/config.toml, port 54424):
// request a link from the sign-in screen, read the email, open the link, choose a new password, and prove the
// old password and the other session are dead.
//
// Mailpit accepts anything, so this does not prove delivery from the hosted sender.
const MAILPIT = process.env.MAILPIT_URL || 'http://127.0.0.1:54424';
const { api, anonKey } = localStack();

async function authCall(path, body) {
  const response = await fetch(`${api}${path}`, {
    method: 'POST',
    headers: { apikey: anonKey, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

async function messagesTo(email) {
  const response = await fetch(
    `${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`,
  );
  return (await response.json()).messages ?? [];
}

// The recovery link in the newest message to `email`, once it has arrived.
async function recoveryLinkFor(email) {
  await expect
    .poll(async () => (await messagesTo(email)).length, {
      timeout: 20000,
      intervals: [250, 500, 1000],
    })
    .toBeGreaterThan(0);
  const [newest] = await messagesTo(email);
  const message = await (await fetch(`${MAILPIT}/api/v1/message/${newest.ID}`)).json();
  const body = `${message.HTML ?? ''}\n${message.Text ?? ''}`;
  const match = body.match(/https?:\/\/[^\s"'<>]+type=recovery[^\s"'<>]*/);
  if (!match) throw new Error('no recovery link in the email');
  return match[0].replaceAll('&amp;', '&');
}

test.describe('password recovery (D-PW1)', () => {
  let tenant;
  const NEW_PASSWORD = 'a-brand-new-password-1';

  test.beforeAll(async () => {
    test.setTimeout(120000);
    tenant = await createTenant({
      label: 'recovery',
      format: 'cup_taster',
      eventName: 'Recovery e2e event',
      payload: { stage: null, standings: [], eventName: 'Recovery e2e event' },
    });
  });
  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('asks for a link, follows it, chooses a new password, and ends the old password and other sessions', async ({
    page,
  }) => {
    test.setTimeout(120000);
    // A second session of the same login, to be ended by the reset.
    const other = await authCall('/auth/v1/token?grant_type=password', {
      email: tenant.email,
      password: tenant.password,
    });
    expect(other.status).toBe(200);

    // 1. From the sign-in screen: Forgot password? -> the request screen -> the one answer.
    await page.goto('/app/');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await page.getByRole('link', { name: 'Forgot password?' }).click();
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeFocused();
    await page.getByLabel('Email').fill(tenant.email);
    await page.getByRole('button', { name: 'Send link' }).click();
    const answer = page.getByRole('status').filter({ hasText: 'If that address has an account' });
    await expect(answer).toHaveText('If that address has an account, we sent a link.');

    // 2. The same words for an address that has no account, and no mail goes to it.
    const stranger = `nobody-${Date.now()}@local.test`;
    await page.getByRole('button', { name: 'Use a different address' }).click();
    await page.getByLabel('Email').fill(stranger);
    await page.getByRole('button', { name: 'Send link' }).click();
    await expect(answer).toHaveText('If that address has an account, we sent a link.');
    expect(await messagesTo(stranger)).toHaveLength(0);

    // 3. Use the actual Mailpit href. A scanner and a second open must leave it unspent.
    const link = await recoveryLinkFor(tenant.email);
    const url = new URL(link);
    expect(url.origin + url.pathname).toBe('http://127.0.0.1:5273/app/');
    expect(url.search).toBe('');
    expect(new URLSearchParams(url.hash.slice(1)).has('token_hash')).toBe(true);
    let checks = 0;
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === '/auth/v1/verify') checks++;
    });
    const confirm = page.getByRole('button', { name: 'Set a new password' });
    await page.setViewportSize({ width: 360, height: 760 });
    for (let i = 0; i < 2; i++) {
      await page.goto('about:blank');
      await page.goto(link);
      await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeFocused();
      await expect(confirm).toBeVisible();
      expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );
      expect(new URL(page.url()).hash).toBe('');
      expect(checks).toBe(0);
      await expect(page.getByLabel('New password', { exact: true })).toHaveCount(0);
    }
    await confirm.click();
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toBeFocused();
    expect(checks).toBe(1);
    expect(page.url()).not.toContain('#');
    await expect(page.locator('.events-org-eyebrow')).toHaveCount(0);

    // 4. Choose the password; the console follows Continue.
    await page.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
    await page.getByLabel('Confirm password').fill(NEW_PASSWORD);
    await page.getByRole('button', { name: 'Save password' }).click();
    await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.locator('.events-org-eyebrow')).toBeVisible();

    // 5. A reload never brings the form or the token back (the address was cleaned in place: no history entry holds it).
    await page.reload();
    await expect(page.locator('.events-org-eyebrow')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Choose a new password' })).toHaveCount(0);

    // 6. The old password is dead, the new one works, and the other session was ended.
    const old = await authCall('/auth/v1/token?grant_type=password', {
      email: tenant.email,
      password: tenant.password,
    });
    expect(old.status).toBe(400);
    const fresh = await authCall('/auth/v1/token?grant_type=password', {
      email: tenant.email,
      password: NEW_PASSWORD,
    });
    expect(fresh.status).toBe(200);
    const refresh = await authCall('/auth/v1/token?grant_type=refresh_token', {
      refresh_token: other.body.refresh_token,
    });
    expect(refresh.status).toBe(400);

    // 7. The link is spent: opening it again says so, in words, with a way to ask for a new one.
    await page.goto('about:blank');
    await page.goto(link);
    await confirm.click();
    await expect(page.getByText(/expired or was already used/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
    expect(page.url()).not.toContain('error');
    await page.getByRole('link', { name: 'Request a new link' }).click();
    await expect(page.getByRole('heading', { name: 'Forgot your password?' })).toBeVisible();
  });

  // The cloud project requires the current password to set a new one; the local stack does not, so this proves
  // the screen works with the field filled and that GoTrue ignores `current_password` when the setting is off
  // (the case before the cloud setting was switched on). It does NOT prove the setting-on refusal: that needs a
  // GoTrue with the option on (see the PR's manual check list).
  test('Change password asks for the current password and changes it', async ({ page }) => {
    test.setTimeout(120000);
    const own = await createTenant({
      label: 'change-password',
      format: 'cup_taster',
      eventName: 'Change password e2e event',
      payload: { stage: null, standings: [], eventName: 'Change password e2e event' },
    });
    try {
      const NEXT = 'another-new-password-2';
      await page.goto('/app/');
      await page.getByLabel('Email').fill(own.email);
      await page.getByLabel('Password', { exact: true }).fill(own.password);
      await page.getByRole('button', { name: 'Sign in' }).click();
      await page.goto('/app/#/account/password');
      await expect(page.getByRole('heading', { name: 'Change password' })).toBeVisible();
      await page.getByLabel('Current password').fill(own.password);
      await page.getByLabel('New password', { exact: true }).fill('too-short-1');
      await page.getByLabel('Confirm password').fill('too-short-1');
      await page.getByRole('button', { name: 'Save password' }).click();
      await expect(page.getByRole('status').filter({ hasText: 'at least 12' })).toBeVisible();
      await page.getByLabel('New password', { exact: true }).fill(NEXT);
      await page.getByLabel('Confirm password').fill(NEXT);
      await page.getByRole('button', { name: 'Save password' }).click();
      await expect(page.getByRole('heading', { name: 'Password changed' })).toBeVisible();
      const old = await authCall('/auth/v1/token?grant_type=password', {
        email: own.email,
        password: own.password,
      });
      expect(old.status).toBe(400);
      const fresh = await authCall('/auth/v1/token?grant_type=password', {
        email: own.email,
        password: NEXT,
      });
      expect(fresh.status).toBe(200);
    } finally {
      await own.cleanUp();
    }
  });
});
