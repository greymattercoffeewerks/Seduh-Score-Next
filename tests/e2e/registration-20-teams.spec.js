import { test, expect as baseExpect } from '@playwright/test';
import { createTenant, localStack, serviceRoleKey } from './support/tenants.js';

// The organiser's side of registration with a realistic BTC field: 20 teams (the March 2027 run), against the real app
// and the real local Supabase stack. Registrations arrive through the same service-role door the registration-submit
// Edge Function calls (the Edge Function and Turnstile are not served locally; pgTAP 105 covers the door itself).
// No email is sent and nothing leaves the machine.
//
// What it walks: setup (no-deadline fee) -> 20 registrations, one email entering two teams (allowed since 22 Dec) and two
// teams that chose the SAME name -> the list shows all 20 awaiting payment -> every fee ticked -> each team seeded onto
// the roster by hand (20 clicks, as an organiser would do it) -> the clashing name is refused with words that point to
// Rename -> Rename -> seeded -> CSV has 20 rows -> the roster holds 20 teams -> the draw makes 10 pairs and uses every team
// once -> one team withdraws and the draw of the other 19 is refused (odd team count, still undecided).

const expect = baseExpect.configure({ timeout: 20000 });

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

async function service(path, { method = 'GET', body } = {}) {
  const { api } = localStack();
  const key = serviceRoleKey();
  const res = await fetch(`${api}/rest/v1/${path}`, {
    method,
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${path} failed: ${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

const COUNTRIES = ['BN', 'MY', 'SG', 'ID', 'TH', 'PH', 'VN', 'HK', 'KR', 'TW'];
// 18 distinct names, then the same name twice ("Kopi Crew"): 20 registrations.
const NAMES = [
  ...Array.from({ length: 18 }, (_, i) => `Team ${String.fromCharCode(65 + i)} Roasters`),
  'Kopi Crew',
  'Kopi Crew',
];
const member = (n, i) => ({ name: `Competitor ${n}-${i}`, dob: '1992-03-04' });

test.describe('Registration, organiser side, 20 BTC teams (real app, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  test.setTimeout(240000);
  let tenant;
  let event;
  const refs = [];

  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('set up, receive 20 registrations, tick fees, seed, fix a name clash, export, draw', async ({
    page,
  }) => {
    tenant = await createTenant({ label: 'reg20', live: false });
    event = await tenant.createEvent({ format: 'btc', name: `Reg20 ${Date.now()}` });
    await signInAs(page, tenant);

    // setup: open, no place limit, fee with no deadline
    await page.goto(`/app/#/events/${event.id}/registration/setup`);
    await page.getByLabel('Registration is open').check();
    await page.getByLabel('Fee, no deadline').check();
    await page.getByLabel('Reference prefix').fill('R20');
    await page.getByRole('button', { name: 'Save registration setup' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();

    // 20 registrations; teams 1 and 2 share one contact email (one coach, two teams)
    for (let i = 0; i < NAMES.length; i++) {
      const email = i === 1 ? 'team0@example.com' : `team${i}@example.com`;
      const made = await service('rpc/submit_registration', {
        method: 'POST',
        body: {
          p_org_slug: tenant.slug,
          p_event_id: event.id,
          p_contact: {
            teamName: NAMES[i],
            email,
            phone: '+6737123456',
            country: COUNTRIES[i % COUNTRIES.length],
          },
          p_members: [1, 2, 3, 4].map((m) => member(i, m)),
          p_consent: true,
          p_website: '',
        },
      });
      refs.push(made.reference);
    }
    // the same email and the same team name is still refused
    await expect(
      service('rpc/submit_registration', {
        method: 'POST',
        body: {
          p_org_slug: tenant.slug,
          p_event_id: event.id,
          p_contact: {
            teamName: NAMES[0].toUpperCase(),
            email: 'team0@example.com',
            phone: '+6737123456',
            country: 'BN',
          },
          p_members: [1, 2, 3, 4].map((m) => member(0, m)),
          p_consent: true,
          p_website: '',
        },
      }),
    ).rejects.toThrow(/registration_already_registered/);

    // the list: 20 cards, all awaiting payment
    await page.goto(`/app/#/events/${event.id}/registration`);
    await expect(page.locator('.reg-row')).toHaveCount(20);
    await expect(page.getByText('20 registered')).toBeVisible();
    await expect(page.locator('.reg-row[data-status="awaiting_payment"]')).toHaveCount(20);
    // search and filter
    await page.getByLabel('Search by reference, name or email').fill('kopi');
    await expect(page.locator('.reg-row')).toHaveCount(2);
    await page.getByLabel('Search by reference, name or email').fill('');
    await page.getByLabel('Filter by status').selectOption('ready');
    await expect(page.locator('.reg-row')).toHaveCount(0);
    await page.getByLabel('Filter by status').selectOption('');

    // tick all 20 fees
    for (const ref of refs) {
      const card = page.locator('.reg-row', { hasText: ref });
      await card.getByLabel(/^Fee received from/).check();
      await expect(card).toContainText('Ready');
    }
    await expect(page.locator('.reg-row[data-status="ready"]')).toHaveCount(20);
  });

  test('seeding: 19 go on at once, the clashing name is refused with a pointer to Rename, then fixed', async ({
    page,
  }) => {
    await signInAs(page, tenant);
    await page.goto(`/app/#/events/${event.id}/registration`);
    const clashRef = refs[19];
    for (const ref of refs) {
      if (ref === clashRef) continue;
      const card = page.locator('.reg-row', { hasText: ref });
      await card.getByRole('button', { name: 'Seed to roster' }).click();
      await expect(card).toContainText('On roster');
    }
    await expect(page.locator('.reg-row[data-status="on_roster"]')).toHaveCount(19);

    // the second "Kopi Crew" cannot take the same roster name
    const clash = page.locator('.reg-row', { hasText: clashRef });
    await clash.getByRole('button', { name: 'Seed to roster' }).click();
    const note = page.locator('.screen-feedback').first();
    await expect(note).toContainText(/Rename|name is already taken|cannot share a name/i);
    await expect(clash).not.toContainText('On roster');

    // Rename, then seed
    await clash.getByRole('button', { name: /^Rename/ }).click();
    const box = clash.getByLabel(/^New name for/);
    await box.fill('Kopi Crew Two');
    await clash.getByRole('button', { name: 'Save name' }).click();
    await expect(page.getByText('Name changed.')).toBeVisible();
    await page
      .locator('.reg-row', { hasText: clashRef })
      .getByRole('button', { name: 'Seed to roster' })
      .click();
    await expect(page.locator('.reg-row[data-status="on_roster"]')).toHaveCount(20);

    // CSV: one row per registration
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV' }).click(),
    ]);
    const stream = await download.createReadStream();
    let csv = '';
    for await (const chunk of stream) csv += chunk.toString('utf8');
    expect(csv.match(/R20-/g)?.length ?? 0).toBeGreaterThanOrEqual(20);
    expect(csv).toContain('Kopi Crew Two');

    // the roster holds exactly 20 teams
    const teams = await service(`btc_teams?event_id=eq.${event.id}&select=id,name,country_code`);
    expect(teams).toHaveLength(20);
  });

  test('the draw uses every team once, and an odd field after a withdrawal is refused', async ({
    page,
  }) => {
    await signInAs(page, tenant);
    await page.goto(`/app/#/events/${event.id}/registration`);
    const teams = await service(`btc_teams?event_id=eq.${event.id}&select=id,country_code`);
    const result = await page.evaluate(
      async ({ ids }) => {
        const { drawRound1 } = await import('/src/formats/btc/draw.js');
        const full = drawRound1({ teamIds: ids, seed: 'reg20' });
        let odd = null;
        try {
          drawRound1({ teamIds: ids.slice(1), seed: 'reg20' });
        } catch (e) {
          odd = e.code ?? e.message;
        }
        return { pairs: full.pairs, odd };
      },
      { ids: teams.map((t) => t.id) },
    );
    expect(result.pairs).toHaveLength(10);
    const used = result.pairs.flatMap((p) => [p.team1Id, p.team2Id]);
    expect(new Set(used).size).toBe(20);
    expect(result.odd).toBe('odd_team_count');

    // an organiser withdrawing a seeded team leaves 19 registrations holding a place
    const card = page.locator('.reg-row', { hasText: refs[0] });
    await card.getByRole('button', { name: 'Withdraw' }).click();
    await expect(card).toContainText('Withdrawn');
    await expect(page.locator('.reg-row[data-status="withdrawn"]')).toHaveCount(1);
  });
});
