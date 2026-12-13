import { test, expect as baseExpect } from '@playwright/test';
import { createTenant, localStack } from './support/tenants.js';
import { rpc, signInPassword } from './support/api.js';

// BR-F1 part 3: a branded event's banner on the real splash screen, through the real public door. The organiser's
// kit and an event banner are written through the real writer functions (a banner path is a real published object:
// uploaded and checked by the real `branding-promote` function, as the Banners screen does). A wide screen gets the
// landscape banner behind a scrim, a tall one the portrait banner; the credit stays; no banner, no change.

const expect = baseExpect.configure({ timeout: 20000 });

async function uploadBanner(tenant, token, eventId, kind) {
  // a real, small, valid PNG of the right SHAPE: the function checks the shape (to 1%), size and bytes
  const [width, height] =
    kind === 'banner_landscape'
      ? [640, 360]
      : kind === 'sponsor_logo' || kind === 'logo'
        ? [300, 150]
        : [360, 640];
  const { default: zlib } = await import('node:zlib');
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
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
  for (let x = 0; x < width; x += 1) row.set([230, 120, 60], 1 + x * 3);
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const path = `${tenant.orgId}/${crypto.randomUUID()}`;
  const { api: base, anonKey: anon } = localStack();
  const up = await fetch(`${base}/storage/v1/object/branding-incoming/${path}`, {
    method: 'POST',
    headers: { apikey: anon, authorization: `Bearer ${token}`, 'content-type': 'image/png' },
    body: png,
  });
  if (!up.ok) throw new Error(`upload failed: ${up.status} ${await up.text()}`);
  const promoted = await fetch(`${base}/functions/v1/branding-promote`, {
    method: 'POST',
    headers: {
      apikey: anon,
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ orgId: tenant.orgId, kind, eventId, path }),
  });
  if (!promoted.ok) throw new Error(`promote failed: ${promoted.status} ${await promoted.text()}`);
  return (await promoted.json()).path;
}

test.describe('the splash with an event banner (real app, real database, real function)', () => {
  test('a wide screen shows the landscape banner behind the brand, a tall one the portrait banner', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const tenant = await createTenant({ label: 'brf1c', live: false });
    const event = await tenant.createEvent({ format: 'btc', name: 'Splash Night' });
    const token = (await signInPassword(tenant)).token;
    const landscape = await uploadBanner(tenant, token, event.id, 'banner_landscape');
    const portrait = await uploadBanner(tenant, token, event.id, 'banner_portrait');
    await rpc(
      'org_set_branding',
      {
        p_org_id: tenant.orgId,
        p_display_name: 'Splash Roasters',
        p_accent_hex: '#e91e63',
        p_logo_path: null,
        p_logo_alt: null,
      },
      { token },
    );
    await rpc(
      'event_set_banner',
      {
        p_event_id: event.id,
        p_landscape_path: landscape,
        p_portrait_path: portrait,
        p_alt: 'Night',
      },
      { token },
    );

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/app/#/live/${tenant.slug}/splash`);
    const wide = page.locator('.splash-banner-host img');
    await expect(wide).toHaveAttribute('src', new RegExp(`${landscape}$`));
    await expect(page.locator('.splash-brand')).toContainText('Splash Roasters');
    await expect(page.locator('.powered-by').first()).toBeVisible();
    // the picture really loaded (the public bucket serves it)
    await expect
      .poll(() => wide.evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    if (process.env.SPLASH_SHOT) await page.screenshot({ path: process.env.SPLASH_SHOT });

    await page.setViewportSize({ width: 1080, height: 1920 });
    await page.reload();
    await expect(page.locator('.splash-banner-host img')).toHaveAttribute(
      'src',
      new RegExp(`${portrait}$`),
    );
  });

  test('an event with no banner has none on the splash', async ({ page }) => {
    const tenant = await createTenant({ label: 'brf1d', live: false });
    await tenant.createEvent({ format: 'btc', name: 'Plain Night' });
    const token = (await signInPassword(tenant)).token;
    await rpc(
      'org_set_branding',
      {
        p_org_id: tenant.orgId,
        p_display_name: 'Plain Roasters',
        p_accent_hex: null,
        p_logo_path: null,
        p_logo_alt: null,
      },
      { token },
    );
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/app/#/live/${tenant.slug}/splash`);
    await expect(page.locator('.splash-brand')).toContainText('Plain Roasters');
    await expect(page.locator('.splash-banner-host img')).toHaveCount(0);
  });

  test('sponsors (Branding+): every listed sponsor logo is on the splash, in order, loaded from the public bucket', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const tenant = await createTenant({ label: 'brf2a', live: false });
    const event = await tenant.createEvent({ format: 'btc', name: 'Sponsor Night' });
    const token = (await signInPassword(tenant)).token;
    const first = await uploadBanner(tenant, token, event.id, 'sponsor_logo');
    const second = await uploadBanner(tenant, token, event.id, 'sponsor_logo');
    await rpc(
      'org_set_branding',
      {
        p_org_id: tenant.orgId,
        p_display_name: 'Sponsor Roasters',
        p_accent_hex: null,
        p_logo_path: null,
        p_logo_alt: null,
      },
      { token },
    );
    await rpc(
      'event_set_sponsors',
      {
        p_event_id: event.id,
        p_sponsors: [
          { name: 'Acme Roasters', logo_path: first, permission: true },
          { name: 'Beta Beans', logo_path: second, permission: true },
        ],
      },
      { token },
    );
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/app/#/live/${tenant.slug}/splash`);
    const logos = page.locator('.splash-sponsors img');
    await expect(logos).toHaveCount(2);
    await expect(logos.nth(0)).toHaveAttribute('alt', 'Acme Roasters');
    await expect(logos.nth(1)).toHaveAttribute('alt', 'Beta Beans');
    await expect(logos.nth(0)).toHaveAttribute('src', new RegExp(`${first}$`));
    await expect
      .poll(() => logos.nth(0).evaluate((img) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expect(page.locator('.powered-by').first()).toBeVisible();
  });

  test('the printed results sheet shows the organiser logo above the title and every sponsor in the footer', async ({
    page,
  }) => {
    test.setTimeout(150000);
    const tenant = await createTenant({ label: 'brf3a', live: false });
    const event = await tenant.createEvent({ format: 'btc', name: 'Sheet Night' });
    const token = (await signInPassword(tenant)).token;
    const orgLogo = await uploadBanner(tenant, token, event.id, 'logo');
    const first = await uploadBanner(tenant, token, event.id, 'sponsor_logo');
    const second = await uploadBanner(tenant, token, event.id, 'sponsor_logo');
    await rpc(
      'org_set_branding',
      {
        p_org_id: tenant.orgId,
        p_display_name: 'Sheet Roasters',
        p_accent_hex: null,
        p_logo_path: orgLogo,
        p_logo_alt: 'Sheet Roasters logo',
      },
      { token },
    );
    await rpc(
      'event_set_sponsors',
      {
        p_event_id: event.id,
        p_sponsors: [
          { name: 'Acme Roasters', logo_path: first, permission: true },
          { name: 'Beta Beans', logo_path: second, permission: true },
        ],
      },
      { token },
    );
    await rpc(
      'publish_event_results',
      {
        p_org_id: tenant.orgId,
        p_event_id: event.id,
        p_payload: {
          format: 'cup_taster',
          eventName: 'Sheet Night',
          podium: [{ rank: 1, name: 'Champion', correct: 5, total: 6 }],
        },
      },
      { token },
    );
    await page.goto(`/results/?sheet=${event.id}`);
    const logo = page.locator('.results-sheet-org-logo');
    await expect(logo).toHaveAttribute('src', new RegExp(`${orgLogo.replace(/\./g, '\\.')}$`));
    await expect(logo).toHaveAttribute('alt', 'Sheet Roasters logo');
    const sponsors = page.locator('.results-sheet-sponsor-logo');
    await expect(sponsors).toHaveCount(2);
    await expect(sponsors.nth(0)).toHaveAttribute('alt', 'Acme Roasters');
    await expect(sponsors.nth(1)).toHaveAttribute('alt', 'Beta Beans');
    for (const image of [logo, sponsors.nth(0), sponsors.nth(1)]) {
      await expect
        .poll(() => image.evaluate((img) => img.complete && img.naturalWidth > 0))
        .toBe(true);
    }
  });
});
