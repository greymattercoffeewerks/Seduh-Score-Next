import { test } from '@playwright/test';
import { createPlatformAdmin, removePlatformAdmin } from './support/admins.js';
import { expect, heading, signIn, enrol, expectFitsAndTappable } from './support/adminUi.js';
import { openRail } from './support/adminRail.js';

// Admin World W6: Admins and access against the real page and the real local Supabase stack. The list comes from
// admin_list_admins; the signed-in admin is marked "You" with an enrolled authenticator, and no response carries a
// factor id, a secret or a user id.

test.describe('Admins and access (real page, real local Supabase)', () => {
  let admin;

  test.beforeAll(async () => {
    test.setTimeout(90000);
    admin = await createPlatformAdmin('admins-panel');
  });

  test.afterAll(async () => {
    if (admin) removePlatformAdmin(admin);
  });

  test('lists the admins with You on the signed-in one, shows the four checks, and fits 360px', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const bodies = [];
    page.on('response', async (response) => {
      if (!response.url().includes('/rest/v1/rpc/admin_list_admins')) return;
      bodies.push(await response.text().catch(() => ''));
    });
    await signIn(page, admin);
    await enrol(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openRail(page);
    await page.locator('nav').getByRole('link', { name: 'Admins and access' }).click();
    await expect(heading(page)).toHaveText('Admins and access');

    const mine = page.locator('li.adm-admin').filter({ hasText: admin.email });
    await expect(mine).toHaveCount(1);
    await expect(mine).toContainText('You');
    await expect(mine).toContainText('Authenticator enrolled');
    await expect(mine).toContainText('aal2 · active');
    await expect(page.locator('li.adm-gate-check')).toHaveCount(4);
    await expect(page.locator('li.adm-gate-check').nth(3)).toContainText('minute');
    await expectFitsAndTappable(page);

    expect(bodies.length).toBeGreaterThan(0);
    for (const body of bodies) {
      expect(body).not.toContain(admin.userId);
      expect(body).not.toMatch(/"(id|user_id|factor_id|secret)"/);
    }
  });
});
