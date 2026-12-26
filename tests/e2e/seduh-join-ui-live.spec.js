import { test, expect as baseExpect } from '@playwright/test';
import { serviceRoleKey } from './support/tenants.js';
import { sqlAsOwner } from './support/admins.js';
import { rpc, send } from './support/api.js';

// Open Seduh ID sign-up (migration 20270128100000): /id/claim/#join in a real browser at 360px against the real app and the
// real local Supabase stack (real Auth, real emailed code in Mailpit, the real join_seduh_id door). The Edge Function
// `seduh-join` needs the Cloudflare secret, which the local stack does not have, so the browser's call to it is answered here
// by a stand-in that does exactly what the function does AFTER its checks (service-role ticket, login, emailed code). The
// function's own branches are covered by supabase/functions/seduh-join/handler.test.js and pgTAP 147 covers the door.
// Proves: the closed-door and full-for-today messages; the whole happy path (email, robot check, emailed code, name, country,
// handle, 18+, a Seduh ID numbered from #0026, a phone-less self_signup identity, a public page); and that the door refuses a
// real session with no ticket, and a password session even WITH a ticket (the amr rule, against real Auth tokens).

const MAILPIT = process.env.MAILPIT_URL || 'http://127.0.0.1:54424';
const expect = baseExpect.configure({ timeout: 20000 });
const tag = Date.now().toString(36);
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

test.use({ viewport: { width: 360, height: 780 } });
test.describe.configure({ mode: 'serial' });

async function codeFor(email) {
  const search = async () =>
    (
      await (
        await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)
      ).json()
    ).messages ?? [];
  await expect
    .poll(async () => (await search()).length, { intervals: [250, 500, 1000] })
    .toBeGreaterThan(0);
  const [newest] = await search();
  const message = await (await fetch(`${MAILPIT}/api/v1/message/${newest.ID}`)).json();
  const match = `${message.Text ?? ''}\n${message.HTML ?? ''}`.match(/\b(\d{6})\b/);
  if (!match) throw new Error('no six-digit code in the email');
  return match[1];
}

// what seduh-join does once its checks pass: the ticket, the login (no password), the emailed code
async function ticketAndCode(email) {
  const ticket = await rpc('seduh_join_ticket', { p_email: email }, { token: serviceRoleKey() });
  expect([200, 204], JSON.stringify(ticket.body)).toContain(ticket.status);
  await send('/auth/v1/admin/users', {
    method: 'POST',
    token: serviceRoleKey(),
    body: { email, email_confirm: true },
  }); // 422 when it exists: fine
  const otp = await send('/auth/v1/otp', {
    method: 'POST',
    body: { email, create_user: false },
  });
  expect(otp.status, JSON.stringify(otp.body)).toBe(200);
}

async function openedWithCode(email) {
  await ticketAndCode(email);
  const verify = await send('/auth/v1/verify', {
    method: 'POST',
    token: null,
    body: { type: 'email', email, token: await codeFor(email) },
  });
  expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  return verify.body.access_token;
}

async function stubPage(page, answer) {
  await page.route('**/challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: 'window.turnstile={render:function(el,o){el.textContent="check";setTimeout(function(){o.callback("e2e-token")},0);return "w1"},reset:function(){},remove:function(){}}',
    }),
  );
  await page.route('**/functions/v1/seduh-join', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    const { status, body } = await answer(route.request().postDataJSON());
    await route.fulfill({
      status,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  });
}

async function toEmailStep(page) {
  // a fresh load each time (a hash-only change would keep the old screen)
  await page.goto('about:blank');
  await page.goto('/id/claim/#join');
  await expect(page.getByRole('heading', { name: 'Start your Seduh ID' })).toBeFocused();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'Your email address' })).toBeFocused();
}

test.afterAll(() => {
  sqlAsOwner('update app.seduh_join_config set enabled = false, daily_cap = 40;');
  // Open sign-ups take numbers from #0026 up without touching the shared sequence (on purpose, so no
  // Pioneer number is wasted). Other specs insert accounts with the sequence's default, so move it
  // past what this file used or their next insert lands on a number a sign-up holds.
  sqlAsOwner(
    "select setval('app.seduh_founding_number_seq', greatest((select last_value from app.seduh_founding_number_seq), (select coalesce(max(founding_number), 0) from app.seduh_accounts)));",
  );
});

test('a shut door and a full day are said in words, with no form', async ({ page }) => {
  await stubPage(page, async () => ({
    status: 503,
    body: { error: 'Sign-up is not open yet.', hint: 'join_closed' },
  }));
  await toEmailStep(page);
  await page.locator('#claim-email').fill(`closed-${tag}@local.test`);
  await expect(page.getByRole('button', { name: 'Send me a code' })).toBeEnabled();
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.getByRole('heading', { name: 'Sign-up is not available' })).toBeVisible();
  await expect(page.locator('#claim-end-message')).toContainText('not open yet');
  await expect(page.locator('form')).toHaveCount(0);

  await page.unroute('**/functions/v1/seduh-join');
  await page.route('**/functions/v1/seduh-join', async (route) => {
    if (route.request().method() === 'OPTIONS')
      return route.fulfill({ status: 204, headers: CORS });
    return route.fulfill({
      status: 429,
      headers: { ...CORS, 'content-type': 'application/json' },
      body: JSON.stringify({ error: 'full', hint: 'join_full' }),
    });
  });
  await toEmailStep(page);
  await page.locator('#claim-email').fill(`full-${tag}@local.test`);
  await page.getByRole('button', { name: 'Send me a code' }).click();
  await expect(page.locator('#claim-end-message')).toContainText('full for today');
});

test('the door itself is shut by default, and refuses a real session with no ticket', async () => {
  sqlAsOwner('update app.seduh_join_config set enabled = false;');
  const email = `noticket-${tag}@local.test`;
  const token = await openedWithCode(email);
  const closed = await rpc(
    'join_seduh_id',
    { p_handle: `nt-${tag}`, p_display_name: 'No Ticket', p_country_code: 'BN', p_adult: true },
    { token },
  );
  expect(closed.status).toBe(400);
  expect(closed.body.hint).toBe('join_closed');

  sqlAsOwner('update app.seduh_join_config set enabled = true, daily_cap = 40;');
  // a login opened by emailed code, but the Edge Function never wrote a ticket for it (a script calling the door directly)
  sqlAsOwner(`delete from app.seduh_join_tickets where email = '${email}';`);
  const refused = await rpc(
    'join_seduh_id',
    { p_handle: `nt-${tag}`, p_display_name: 'No Ticket', p_country_code: 'BN', p_adult: true },
    { token },
  );
  expect(refused.status).toBe(400);
  expect(refused.body.hint).toBe('join_not_started');
});

test('a password session is refused even with a ticket (the emailed-code rule, real Auth tokens)', async () => {
  sqlAsOwner('update app.seduh_join_config set enabled = true, daily_cap = 40;');
  const email = `pw-${tag}@local.test`;
  const created = await send('/auth/v1/admin/users', {
    method: 'POST',
    token: serviceRoleKey(),
    body: { email, password: `Pw-${tag}-1234!`, email_confirm: true },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  await rpc('seduh_join_ticket', { p_email: email }, { token: serviceRoleKey() });
  const signedIn = await send('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email, password: `Pw-${tag}-1234!` },
  });
  expect(signedIn.status).toBe(200);
  const refused = await rpc(
    'join_seduh_id',
    { p_handle: `pw-${tag}`, p_display_name: 'Password', p_country_code: 'BN', p_adult: true },
    { token: signedIn.body.access_token },
  );
  expect(refused.status).toBe(400);
  expect(refused.body.hint).toBe('signed_out');
});

test('an address someone pre-registered with a password is refused even with an emailed code', async () => {
  sqlAsOwner('update app.seduh_join_config set enabled = true, daily_cap = 40;');
  const email = `pre-${tag}@local.test`;
  // an attacker signs the victim's address up with a password of their own (Auth sign-up open) ...
  const created = await send('/auth/v1/admin/users', {
    method: 'POST',
    token: serviceRoleKey(),
    body: { email, password: `Pw-${tag}-1234!`, email_confirm: true },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(200);
  // ... then the real owner goes through the page: ticket, emailed code, a real otp session
  const token = await openedWithCode(email);
  const refused = await rpc(
    'join_seduh_id',
    { p_handle: `pre-${tag}`, p_display_name: 'Victim', p_country_code: 'BN', p_adult: true },
    { token },
  );
  expect(refused.status).toBe(400);
  expect(refused.body.hint).toBe('login_has_password');
});

test('a person with no roster entry makes a Seduh ID through the screens', async ({ page }) => {
  sqlAsOwner('update app.seduh_join_config set enabled = true, daily_cap = 40;');
  const email = `ali-${tag}@local.test`;
  const handle = `ali-${tag}`;
  await stubPage(page, async (body) => {
    expect(body.email).toBe(email);
    expect(body.token).toBe('e2e-token');
    await ticketAndCode(email);
    return { status: 200, body: { ok: true } };
  });
  await toEmailStep(page);
  await expect(page.getByRole('button', { name: 'Send me a code' })).toBeEnabled();
  await page.locator('#claim-email').fill(email);
  await page.getByRole('button', { name: 'Send me a code' }).click();

  await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeFocused();
  await page.locator('#claim-code').fill(await codeFor(email));
  await page.getByRole('button', { name: 'Confirm the code' }).click();

  await expect(page.getByRole('heading', { name: 'About you' })).toBeFocused();
  await page.getByLabel('Your name').fill(`Ali Rahman ${tag}`);
  await page.locator('#claim-handle').fill(handle);
  await expect(page.locator('#claim-handle-check')).toHaveText('Available.');
  // 18+ not ticked: refused in words, nothing made
  await page.getByRole('button', { name: 'Create my Seduh ID' }).click();
  await expect(page.locator('#claim-form-status')).toContainText('18 or over');
  await page.getByLabel('I am 18 or over.').check();
  await page.getByRole('button', { name: 'Create my Seduh ID' }).click();

  const title = page.getByRole('heading', { name: /^Seduh ID #\d{4}$/ });
  await expect(title).toBeFocused();
  const number = Number((await title.textContent()).replace('Seduh ID #', ''));
  expect(number).toBeGreaterThanOrEqual(26);
  await expect(page.locator('#claim-see-page')).toHaveAttribute('href', '/id/me/');

  // a phone-less self_signup identity and account, one audit row, the ticket used up
  const row = sqlAsOwner(
    `select i.source || '|' || coalesce(i.phone_e164, 'null') || '|' || a.claim_method || '|' || a.founding_number ` +
      `from app.seduh_accounts a join app.seduh_identities i on i.id = a.identity_id where a.handle = '${handle}';`,
  )
    .toString()
    .trim();
  expect(row).toContain(`self_signup|null|self_signup|${number}`);
  const leftover = sqlAsOwner(
    `select count(*) from app.seduh_join_tickets where email = '${email}';`,
  )
    .toString()
    .trim();
  expect(leftover).toMatch(/^\s*0\s*$/m);

  // the public page answers for the new handle with the person's name
  await page.goto(`/id/${handle}/`);
  await expect(page.getByText(`Ali Rahman ${tag}`).first()).toBeVisible();
});

test('the same person cannot make a second Seduh ID, and the daily cap holds', async () => {
  sqlAsOwner('update app.seduh_join_config set enabled = true, daily_cap = 40;');
  const email = `again-${tag}@local.test`;
  const token = await openedWithCode(email);
  const first = await rpc(
    'join_seduh_id',
    { p_handle: `again-${tag}`, p_display_name: 'Again', p_country_code: 'BN', p_adult: true },
    { token },
  );
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  await rpc('seduh_join_ticket', { p_email: email }, { token: serviceRoleKey() });
  const second = await rpc(
    'join_seduh_id',
    { p_handle: `again2-${tag}`, p_display_name: 'Again', p_country_code: 'BN', p_adult: true },
    { token },
  );
  expect(second.body.hint).toBe('account_exists');

  // the cap: lower it to what has been made today, then one more is refused
  sqlAsOwner(
    `update app.seduh_join_config set daily_cap = (select count(*) from app.seduh_accounts where claim_method = 'self_signup' ` +
      `and claimed_at >= date_trunc('day', now() at time zone 'Asia/Brunei') at time zone 'Asia/Brunei');`,
  );
  const capped = `cap-${tag}@local.test`;
  const capToken = await openedWithCode(capped);
  const full = await rpc(
    'join_seduh_id',
    { p_handle: `cap-${tag}`, p_display_name: 'Cap', p_country_code: 'BN', p_adult: true },
    { token: capToken },
  );
  expect(full.body.hint).toBe('join_full');
});
