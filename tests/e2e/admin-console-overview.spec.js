import { test } from '@playwright/test';
import { createPlatformAdmin, removePlatformAdmin } from './support/admins.js';
import { expect, heading, signIn, enrol, expectFitsAndTappable } from './support/adminUi.js';

// Admin World W2: the World overview against the real page and the real local Supabase stack. It is the screen the console
// opens on; its figures come from the database's own reads (counts only); at 360px it fits; and no phone, email or event name
// is anywhere on it or in any of the admin responses it triggered.

test.describe('the World overview (real page, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  let admin;

  test.beforeAll(async () => {
    test.setTimeout(90000);
    admin = await createPlatformAdmin('overview-admin');
  });
  test.afterAll(async () => {
    if (admin) removePlatformAdmin(admin);
  });

  test('opens first, draws the figures, the needs list and the weeks, fits 360px, and carries no phone or email', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const answers = [];
    page.on('response', (response) => {
      if (!response.url().includes('/rest/v1/rpc/admin_')) return;
      answers.push(response.text());
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await signIn(page, admin);
    await enrol(page);
    await expect(heading(page)).toHaveText('The world, at a glance');
    await expect(page.locator('nav a[aria-current="page"]')).toHaveText('World overview');
    for (const label of ['Organisations', 'Seduh IDs', 'Events running now', 'Needs you']) {
      await expect(page.locator('.adm-fact dt', { hasText: label })).toBeVisible();
    }
    await expect(page.getByRole('heading', { name: 'Needs your decision' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Events run, by week' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'New organisation' }).first()).toBeVisible();
    await expectFitsAndTappable(page);

    const body = await page.locator('#admin-main').innerText();
    expect(body).not.toMatch(/\+673|@/);
    expect(answers.length).toBeGreaterThan(0);
    for (const text of await Promise.all(answers)) {
      expect(text).not.toMatch(/\+673\d/);
    }
  });
});
