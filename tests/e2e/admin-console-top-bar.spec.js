import { test } from '@playwright/test';
import { createPlatformAdmin, removePlatformAdmin } from './support/admins.js';
import { expect, heading, signIn, enrol, expectFitsAndTappable } from './support/adminUi.js';

// Admin World W1b: the top bar. The environment tag says which site this is, the ring counts the second-factor window,
// the Dark button flips and keeps the surface (this tab only), and the search finds an organisation by link name and
// opens it. Real page, real local stack, at 360px first.

test.describe('the admin console top bar (real page, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  let admin;

  test.beforeAll(async () => {
    test.setTimeout(90000);
    admin = await createPlatformAdmin('top-bar-admin');
  });

  test.afterAll(async () => {
    if (admin) removePlatformAdmin(admin);
  });

  test('tag, ring, theme and search at 360px', async ({ page }) => {
    test.setTimeout(90000);
    await signIn(page, admin);
    await enrol(page);
    await page.setViewportSize({ width: 360, height: 800 });
    const bar = page.locator('header');

    // the environment is on screen at every width
    await expect(bar.getByText('Local', { exact: true })).toBeVisible();

    // the ring: its time is its accessible name (the words are for wide screens)
    await expect(
      bar.getByRole('img', { name: /Second factor verified, \d+ minutes left/ }),
    ).toBeVisible();
    await expectFitsAndTappable(page);

    // light or dark: kept for this tab through a reload
    const html = page.locator('html');
    const dark = bar.getByRole('button', { name: 'Dark mode' });
    await expect(dark).toHaveAttribute('aria-pressed', 'false');
    await dark.click();
    await expect(html).toHaveAttribute('data-surface', 'stage');
    await expect(dark).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(html).toHaveAttribute('data-surface', 'stage');
    await bar.getByRole('button', { name: 'Dark mode' }).click();
    await expect(html).toHaveAttribute('data-surface', 'paper');

    // search: "/" focuses it, a link name finds the organisation, Enter opens it
    const search = page.getByRole('combobox', { name: 'Search' });
    await page.locator('body').press('/');
    await expect(search).toBeFocused();
    await search.fill('local-dev');
    const option = page.getByRole('option').first();
    await expect(option).toBeVisible();
    await expectFitsAndTappable(page);
    await search.press('Enter');
    await expect(page).toHaveURL(/#\/orgs\/[0-9a-f-]{36}$/);
    await expect(heading(page)).toBeVisible();
    await expect(search).toHaveValue('');

    // nothing typed is in the address
    expect(page.url()).not.toContain('local-dev');
  });
});
