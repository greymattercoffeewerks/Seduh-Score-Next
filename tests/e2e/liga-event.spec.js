import { test, expect as baseExpect } from '@playwright/test';
import { createTenant } from './support/tenants.js';

// Liga Seduh, a TEST event from the demo loader to a finished Final, against the real app and a real local Supabase
// stack. The format is hidden from organisers (it is not in the new-event list), so the event is created through the
// API; everything after that is a button the organiser presses. Proves end to end: the demo loads eight brewers and
// decided matches (a clean vote, a sweep, a deadlock, a no-show, a walkover); the table has a tie at the cut and the
// Final refuses to start until it is settled and recorded; the Final takes five votes, Confirm appears only once all
// five are in, and a champion is named.

const expect = baseExpect.configure({ timeout: 15000 });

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

test.describe('Liga Seduh, demo to a finished Final (real app, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  let tenant;

  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('load the demo, settle the tie at the cut, play the Final, name a champion', async ({
    page,
    browser,
  }) => {
    test.setTimeout(240000);
    tenant = await createTenant({ label: 'liga1', live: false });
    const event = await tenant.createEvent({
      format: 'liga_seduh',
      name: `Liga ${Date.now()}`,
    });
    await signInAs(page, tenant);
    await page.evaluate(async (id) => {
      const mod = await import('/src/core/supabaseClient.js');
      const { error } = await mod
        .getSupabase()
        .from('events')
        .update({ is_test: true })
        .eq('id', id);
      if (error) throw new Error(error.message);
    }, event.id);
    await page.goto('about:blank');
    await page.goto(`/app/#/events/${event.id}/liga/matches`);

    await expect(page.locator('.is-test-banner')).toBeVisible();
    await page.getByRole('button', { name: 'Load demo' }).click();
    await expect(page.getByText(/Demo loaded: 8 brewers/)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Standings' })).toBeVisible();

    // every demo match is decided, so the rounds start collapsed: open both (round 1 has the sweep, round 2 the
    // deadlock and the walkover)
    await page.getByText('Round 1 (done)').click();
    await page.getByText('Round 2 (done)').click();
    // what the demo is for: a walkover (the no-show), a sweep and a deadlock are all on screen
    await expect(page.getByText(/wins by walkover/)).toBeVisible();
    await expect(page.getByText(/a sweep, then a revote/).first()).toBeVisible();
    await expect(page.getByText(/a deadlock, settled by the judge/).first()).toBeVisible();

    // on a 360px phone the page never scrolls sideways and the six-column table fits its card (the table used to be
    // wider than the card, and the screen sized itself to it)
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 360, height: 800 });
    await expect
      .poll(() =>
        page.evaluate(() => ({
          page: document.documentElement.scrollWidth - window.innerWidth,
          table: (() => {
            const wrap = document.querySelector('.liga-table-wrap');
            return wrap ? wrap.scrollWidth - wrap.clientWidth : 0;
          })(),
        })),
      )
      .toEqual({ page: 0, table: 0 });
    await page.setViewportSize(desktop);

    // the table has brewers level at the cut: the Final will not start until the tie is settled
    const start = page.getByRole('button', { name: 'Start the Final' });
    await expect(page.getByText(/are level at the cut/).first()).toBeVisible();
    await expect(start).toHaveAttribute('aria-disabled', 'true');

    // settle it: tick who goes through, say how, name the judges (the demo's names are pre-filled)
    await page.locator('.liga-final-pick input[type="checkbox"]').first().check();
    await page.locator('#liga-method').selectOption({ index: 0 });
    await page.locator('#liga-note').fill('Settled on stage');
    await expect(page.locator('#liga-j1')).not.toHaveValue('');
    await expect(start).not.toHaveAttribute('aria-disabled', 'true');
    await start.click();

    // the Final: 5 votes (three brewers, two external judges), Confirm only when all five are in
    const final = page.locator('article.liga-match', { hasText: 'Final' }).last();
    await expect(final).toBeVisible();
    const cups = final.locator('button[data-cup]');
    await expect(cups).toHaveCount(3);
    await expect(final.getByRole('button', { name: 'Confirm result' })).toHaveCount(0);
    for (let i = 0; i < 3; i += 1) await cups.nth(0).click();
    await expect(final.getByText('3 of 5 votes in')).toBeVisible();
    await expect(final.getByRole('button', { name: 'Confirm result' })).toHaveCount(0);
    for (let i = 0; i < 2; i += 1) await cups.nth(1).click();
    await expect(final.getByText('5 of 5 votes in')).toBeVisible();
    await final.getByRole('button', { name: 'Confirm result' }).click();
    await expect(page.locator('.liga-champion')).toContainText('Champion:');

    // the room: put the event on the audience displays, then a phone and a projector name the same champion, show points
    // only (never a vote count) and carry the TEST marker
    const champion = (await page.locator('.liga-champion').innerText())
      .replace(/^Champion:\s*/, '')
      .trim();
    expect(champion).toMatch(/\S/);
    // a TEST event is never published: the Public results card offers only the preview
    await expect(page.getByRole('button', { name: 'Preview the results sheet' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Publish results' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Show this event' }).click();
    await expect(page.getByText(/Live now on/)).toBeVisible();
    // anonymous, in their own contexts, as a real audience is
    const phone = await (
      await browser.newContext({ viewport: { width: 360, height: 740 } })
    ).newPage();
    const projector = await (
      await browser.newContext({ viewport: { width: 1920, height: 1080 } })
    ).newPage();
    await phone.goto(`/app/#/live/${tenant.slug}/phone`);
    await projector.goto(`/app/#/live/${tenant.slug}/projector`);
    await expect(phone.locator('.liga-aud-champion')).toContainText(champion);
    await expect(phone.locator('.liga-aud-phone')).toContainText('The table');
    await expect(phone.locator('.viewer-shell-body')).not.toContainText(/vote/i);
    await expect(phone.locator('.is-test-banner')).toBeVisible();
    await expect(projector.locator('.stage-champion-name')).toContainText(champion);
    await expect(projector.locator('.is-test-banner')).toBeVisible();
  });
});
