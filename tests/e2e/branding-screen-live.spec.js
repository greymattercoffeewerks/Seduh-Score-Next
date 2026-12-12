import { test, expect as baseExpect } from '@playwright/test';
import { createTenant } from './support/tenants.js';
import { rest, signInPassword } from './support/api.js';

// BR-F1: the Branding screen (#/branding) in a real browser, against the real app, the real local Supabase stack and the
// real `branding-promote` function. An owner sets a name and an accent colour, picks a logo, saves, and the kit is what
// the database holds, with the logo published to the public bucket and served as an image; then removes it all.
// What the database and the function refuse is proved in pgTAP 106/107/109 and the function's tests; this proves the
// screen an owner actually uses does the whole walk.

const expect = baseExpect.configure({ timeout: 15000 });

// A real 1 by 1 PNG: the screen shrinks and re-encodes it in the browser before it is sent.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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

test.describe('the Branding screen (real app, real local Supabase, real function)', () => {
  test('an owner sets a name, colour and logo, sees it saved and published, and removes it all', async ({
    page,
  }) => {
    test.setTimeout(120000);
    const tenant = await createTenant({ label: 'brf1', live: false });
    const token = (await signInPassword(tenant)).token;
    await page.setViewportSize({ width: 360, height: 780 });
    await signInAs(page, tenant);

    await page.locator('.events-org').getByRole('link', { name: 'Branding' }).click();
    await expect(page.getByRole('heading', { name: 'Branding', level: 1 })).toBeVisible();

    await page.locator('#branding-name').fill('E2E Roasters');
    // A suggested colour is one tap (the browser's own picker does not open on every device)
    await page.getByRole('button', { name: 'Blue, #1d4ed8' }).click();
    await expect(page.locator('#branding-hex')).toHaveValue('#1d4ed8');
    await expect(page.getByRole('button', { name: 'Blue, #1d4ed8' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    if (process.env.BRANDING_SHOT_SWATCH)
      await page.screenshot({ path: process.env.BRANDING_SHOT_SWATCH, fullPage: true });
    await page.locator('#branding-hex').fill('#e91e63');
    await expect(page.locator('.branding-preview-name').first()).toHaveText('E2E Roasters');
    await page.locator('#branding-logo-file').setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: PNG_1X1,
    });
    await expect(page.locator('#branding-feedback')).toHaveText(/Image ready/);
    if (process.env.BRANDING_SHOT)
      await page.screenshot({ path: process.env.BRANDING_SHOT, fullPage: true });

    await page.locator('#branding-save').click();
    await expect(page.locator('#branding-feedback')).toHaveText('Branding saved.');

    const kit = (
      await rest(
        `org_branding?org_id=eq.${tenant.orgId}&select=display_name,accent_hex,logo_path`,
        {
          token,
        },
      )
    ).body[0];
    expect(kit).toMatchObject({ display_name: 'E2E Roasters', accent_hex: '#e91e63' });
    expect(kit.logo_path).toMatch(new RegExp(`^${tenant.orgId}/[0-9a-f]{64}\\.(webp|png)$`));

    // published for everyone: the public address serves the image, long-lived
    const url = await page.locator('.branding-preview-logo').first().getAttribute('src');
    expect(url).toContain(kit.logo_path);
    const served = await page.request.get(url);
    expect(served.status()).toBe(200);
    expect(served.headers()['content-type']).toMatch(/^image\//);

    // it is still there after a reload
    await page.reload();
    await expect(page.locator('#branding-name')).toHaveValue('E2E Roasters');
    await expect(page.locator('#branding-hex')).toHaveValue('#e91e63');

    await page.getByRole('button', { name: 'Remove all branding…' }).click();
    await page.getByRole('button', { name: 'Yes, remove all branding' }).click();
    await expect(page.locator('#branding-feedback')).toHaveText('All branding removed.');
    const after = await rest(`org_branding?org_id=eq.${tenant.orgId}&select=org_id`, { token });
    expect(after.body).toEqual([]);
  });
});
