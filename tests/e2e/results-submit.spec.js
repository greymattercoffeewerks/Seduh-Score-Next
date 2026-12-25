import { test, expect as baseExpect } from '@playwright/test';

// The open "send your results" page (/results-submit/), as an anonymous visitor at 360px, against the real app. The two
// Edge-Function-backed steps are stubbed in the browser because the local stack does not serve them: the Cloudflare
// Turnstile script and results-submit (its database door is exercised for real by pgTAP 148; its handler by vitest).
//
// What it proves: the page stands alone (noindex, no console shell), has no sideways scroll at 360px, keeps "Email me a
// code" and Submit off until their conditions are met, sends the address and token for the code and then the typed form for
// the submit, shows the thank-you, and offers the sample CSV.

const expect = baseExpect.configure({ timeout: 15000 });
const json = (route, body, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
    body: JSON.stringify(body),
  });

test('an anonymous sender can send results through the open page', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 } });
  const page = await context.newPage();
  await page.route('**/challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/javascript',
      body: 'var cb;window.turnstile={render:function(el,o){cb=o.callback;el.textContent="check";setTimeout(function(){cb("e2e-token")},0);return "w1"},reset:function(){setTimeout(function(){cb("e2e-token")},0)},remove:function(){}}',
    }),
  );
  const calls = [];
  await page.route('**/functions/v1/results-submit', async (route) => {
    if (route.request().method() === 'OPTIONS') return json(route, {});
    const body = route.request().postDataJSON();
    calls.push(body);
    return json(route, { ok: true, sent: true });
  });

  await page.goto('/results-submit/');
  if (await page.getByText('Sending results is unavailable').isVisible()) {
    test.skip(
      true,
      'the dev server has no VITE_TURNSTILE_SITE_KEY (reused server): the page fails closed',
    );
  }
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await expect(page.getByRole('heading', { name: 'Send in your results' })).toBeVisible();
  await expect(page.locator('.app-shell-root')).toBeHidden();
  await page.locator('details.ro-import > summary').click();
  await expect(page.getByRole('button', { name: 'Download sample CSV' })).toBeVisible();

  const codeButton = page.getByRole('button', { name: 'Email me a code' });
  const submit = page.locator('button[type=submit]');
  await expect(codeButton).toBeDisabled();
  await expect(submit).toBeDisabled();

  await page.getByLabel('Your name').fill('Sam Sender');
  await page.getByLabel('Your email').fill('sam.sender@example.com');
  await page.getByLabel('Who organised the competition?').fill('Sample Collective');
  await page.getByLabel('Link to the event (optional)').fill('https://example.com/results-post');
  await page.getByLabel('Event name').fill('Sample Cup 2026');
  await page.locator('[name="place"]').first().fill('1');
  await page.locator('[name="competitor"]').first().fill('Siti');
  await page.getByRole('checkbox').check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(
    false,
  );
  await expect(submit).toBeDisabled();

  await expect(codeButton).toBeEnabled();
  await codeButton.click();
  await expect.poll(() => calls.length).toBe(1);
  expect(calls[0]).toMatchObject({
    action: 'code',
    email: 'sam.sender@example.com',
    token: 'e2e-token',
  });

  await page.getByLabel('Six-digit code').fill('123456');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('heading', { name: 'Thank you. We will check it.' })).toBeVisible();
  expect(calls).toHaveLength(2);
  expect(calls[1]).toMatchObject({
    action: 'submit',
    email: 'sam.sender@example.com',
    code: '123456',
    sender_name: 'Sam Sender',
    organiser_name: 'Sample Collective',
    proof_url: 'https://example.com/results-post',
    consent: true,
  });
  expect(calls[1].event.name).toBe('Sample Cup 2026');
  expect(calls[1].placings[0]).toMatchObject({ place: 1, name: 'Siti' });
  await context.close();
});
