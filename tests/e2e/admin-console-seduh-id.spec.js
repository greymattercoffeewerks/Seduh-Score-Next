import { test } from '@playwright/test';
import { createPlatformAdmin, removePlatformAdmin, sqlAsOwner } from './support/admins.js';
import { expect, heading, signIn, enrol, expectFitsAndTappable } from './support/adminUi.js';
import { openRail } from './support/adminRail.js';

// The Seduh ID screen against the real page and the real local Supabase stack. The counts come from the database's
// own function and a row added behind the page's back shows up on Refresh. D-A4 as amended (W7): a name shows only for
// a person with an open item (here, a merge candidate or a queued podium); a phone number never, on the page or in any
// admin response.

test.describe('the Seduh ID screen (real page, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });

  const uniq = Date.now().toString(36);
  const NAME = `Hidden Identity ${uniq}`;
  // a number that no other spec uses: +673 9 then seven digits derived from the clock
  const PHONE = `+6739${String(Date.now()).slice(-7)}`;
  let admin;
  // a second login: an authenticator is enrolled once, so each test signs in with its own
  let second;

  test.beforeAll(async () => {
    test.setTimeout(90000);
    admin = await createPlatformAdmin('seduh-id-admin');
    second = await createPlatformAdmin('seduh-id-items');
  });

  const TWIN = `Twin Candidate ${uniq}`;
  const TWIN_PHONES = [
    `+6738${String(Date.now()).slice(-7)}`,
    `+6737${String(Date.now()).slice(-7)}`,
  ];
  const twins = `phone_e164 in ('${TWIN_PHONES[0]}', '${TWIN_PHONES[1]}')`;

  test.afterAll(async () => {
    sqlAsOwner(
      `delete from app.seduh_not_duplicate_pairs where a_id in (select id from app.seduh_identities where ${twins})`,
    );
    sqlAsOwner(`delete from app.seduh_identities where ${twins}`);
    sqlAsOwner(`delete from app.seduh_identities where phone_e164 = '${PHONE}'`);
    if (admin) removePlatformAdmin(admin);
    if (second) removePlatformAdmin(second);
  });

  test('the numbers are drawn at 360px, Refresh picks up a new identity, and no phone, and no name of an unqueued identity, is ever on the page', async ({
    page,
  }) => {
    test.setTimeout(90000);
    const responses = [];
    page.on('response', (response) => {
      if (!response.url().includes('/rest/v1/rpc/admin_')) return;
      responses.push(response.text());
    });
    await signIn(page, admin);
    await enrol(page);
    await page.setViewportSize({ width: 360, height: 800 });

    await openRail(page);
    await page.locator('nav').getByRole('link', { name: 'Seduh ID' }).click();
    await expect(heading(page)).toHaveText('Seduh ID');
    await expect(page.getByText(/Names show only for people with an open item/)).toBeVisible();
    const total = page.locator('.adm-fact', { hasText: 'Identities in total' }).locator('dd');
    const people = page
      .locator('.adm-fact', { hasText: 'People in all organisations' })
      .locator('dd');
    await page.getByText('All counts', { exact: true }).click();
    await expect(people).toBeVisible();
    // a fresh stack can hold no identity (the empty state) or some; either way the people group is drawn
    const before = (await total.count()) ? Number(await total.innerText()) : 0;
    await expectFitsAndTappable(page);

    sqlAsOwner(
      `insert into app.seduh_identities (phone_e164, display_name, source) values ('${PHONE}', '${NAME}', 'archive')`,
    );
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    await expect(total).toHaveText(String(before + 1));
    await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeFocused();
    await expectFitsAndTappable(page);

    const body = await page.locator('body').innerText();
    expect(body).not.toContain(NAME);
    expect(body).not.toContain(PHONE);
    expect(responses.length).toBeGreaterThan(0);
    for (const text of await Promise.all(responses)) {
      expect(text).not.toContain(NAME);
      expect(text).not.toContain(PHONE);
    }
  });

  test('a likely duplicate is named, fits at 360px, and Different people closes it', async ({
    page,
  }) => {
    test.setTimeout(90000);
    sqlAsOwner(
      `insert into app.seduh_identities (phone_e164, display_name, source, country_code) values ` +
        TWIN_PHONES.map((phone) => `('${phone}', '${TWIN}', 'archive', 'BN')`).join(', '),
    );
    const responses = [];
    page.on('response', (response) => {
      if (response.url().includes('/rest/v1/rpc/admin_')) responses.push(response.text());
    });
    await signIn(page, second);
    await enrol(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await openRail(page);
    await page.locator('nav').getByRole('link', { name: 'Seduh ID' }).click();

    const card = page.getByRole('region', { name: /Merge candidate 1 of/ });
    await expect(card).toContainText(TWIN);
    await expectFitsAndTappable(page);
    await card.getByRole('button', { name: 'Different people' }).click();
    await expect(page.getByText('Marked as different people.')).toBeVisible();
    await expect(page.locator('body')).not.toContainText(TWIN);
    for (const text of await Promise.all(responses)) {
      for (const phone of TWIN_PHONES) expect(text).not.toContain(phone);
    }
  });
});
