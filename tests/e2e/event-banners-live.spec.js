import { test, expect as baseExpect } from '@playwright/test';
import zlib from 'node:zlib';
import { createTenant } from './support/tenants.js';
import { rest, signInPassword } from './support/api.js';

// BR-F1 part 2: an event's Banners screen (#/events/:id/banners) in a real browser, against the real app, the real local
// Supabase stack and the real `branding-promote` function. A picture is cropped to 16:9 and to 9:16 in the browser,
// checked and published by the function, saved with event_set_banner, served from the public bucket, and removed.
// What the database and the function refuse is proved in pgTAP and the function's tests; this proves the screen.

const expect = baseExpect.configure({ timeout: 20000 });

// A solid-colour PNG, built here (no dependency): 8-bit RGB, no filter, zlib-compressed rows.
function solidPng(width, height, [r, g, b]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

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
}

test.describe('the event Banners screen (real app, real local Supabase, real function)', () => {
  test('an organiser adds a wide and a tall banner, sees them published and served, and removes them', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const tenant = await createTenant({ label: 'brf1b', live: false });
    const event = await tenant.createEvent({ format: 'btc', name: 'Banner Night' });
    const token = (await signInPassword(tenant)).token;
    await page.setViewportSize({ width: 360, height: 780 });
    await signInAs(page, tenant);
    await page.goto(`/app/#/events/${event.id}/banners`);
    await expect(page.getByRole('heading', { name: 'Banners', level: 1 })).toBeVisible();

    // a 2400 by 900 picture is wider than 16:9 (cropped at the sides) and much wider than 9:16
    await page.locator('#banner-landscape-file').setInputFiles({
      name: 'wide.png',
      mimeType: 'image/png',
      buffer: solidPng(2400, 900, [200, 80, 40]),
    });
    await expect(page.locator('#banners-feedback')).toHaveText(/Picture ready/);
    await page.locator('#banner-portrait-file').setInputFiles({
      name: 'wide.png',
      mimeType: 'image/png',
      buffer: solidPng(2400, 900, [40, 80, 200]),
    });
    await expect(page.locator('#banners-feedback')).toHaveText(/Picture ready/);
    await page.locator('#banner-alt').fill('A night of brewing');
    if (process.env.BANNER_SHOT)
      await page.screenshot({ path: process.env.BANNER_SHOT, fullPage: true });

    await page.locator('#banners-save').click();
    await expect(page.locator('#banners-feedback')).toHaveText('Banners saved.');

    const row = (
      await rest(
        `event_branding?event_id=eq.${event.id}&select=banner_landscape_path,banner_portrait_path,banner_alt`,
        { token },
      )
    ).body[0];
    expect(row.banner_alt).toBe('A night of brewing');
    for (const path of [row.banner_landscape_path, row.banner_portrait_path]) {
      expect(path).toMatch(new RegExp(`^${tenant.orgId}/[0-9a-f]{64}\\.(webp|jpg|png)$`));
    }
    // the published pictures have the shapes asked for
    const shapes = await page.evaluate(
      async (urls) =>
        Promise.all(
          urls.map(async (u) => {
            const bitmap = await createImageBitmap(await (await fetch(u)).blob());
            return [bitmap.width, bitmap.height];
          }),
        ),
      [page.locator('.banner-preview-landscape img'), page.locator('.banner-preview-portrait img')]
        .length
        ? [
            await page.locator('.banner-preview-landscape img').getAttribute('src'),
            await page.locator('.banner-preview-portrait img').getAttribute('src'),
          ]
        : [],
    );
    const [[lw, lh], [pw, ph]] = shapes;
    expect(Math.abs(lw / lh - 16 / 9)).toBeLessThan(0.02);
    expect(Math.abs(pw / ph - 9 / 16)).toBeLessThan(0.02);

    await page.reload();
    await expect(page.locator('#banner-alt')).toHaveValue('A night of brewing');
    await expect(page.locator('.banner-preview-landscape img')).toBeVisible();

    await page.getByRole('button', { name: 'Remove both banners…' }).click();
    await page.getByRole('button', { name: 'Yes, remove both' }).click();
    await expect(page.locator('#banners-feedback')).toHaveText('Both banners removed.');
    const after = await rest(`event_branding?event_id=eq.${event.id}&select=event_id`, { token });
    expect(after.body).toEqual([]);
  });
});
