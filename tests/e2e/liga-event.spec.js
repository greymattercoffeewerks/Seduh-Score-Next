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

// What each brewer brought to a match: free-text brewer and filter notes on a match card. A note is only a note: it is
// saved through the real door, survives a reload, and never changes the votes of the match it is on.
test.describe('Liga Seduh, noting what a brewer brought (real app, real local Supabase)', () => {
  test.describe.configure({ mode: 'serial' });
  let tenant;

  test.afterAll(async () => {
    await tenant?.cleanUp();
  });

  test('type a brewer and a filter, reload, and they are still there with the votes unchanged', async ({
    page,
  }) => {
    test.setTimeout(180000);
    tenant = await createTenant({ label: 'liga2', live: false });
    const event = await tenant.createEvent({
      format: 'liga_seduh',
      name: `Liga notes ${Date.now()}`,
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
    await page.getByRole('button', { name: 'Load demo' }).click();
    await expect(page.getByText(/Demo loaded: 8 brewers/)).toBeVisible();

    const openFirstMatchNotes = async () => {
      // every demo match is decided, so the rounds start collapsed; round 1's first match is a duo
      const round = page.locator('details', { has: page.getByText('Round 1 (done)') }).first();
      if (!(await round.evaluate((d) => d.open))) await round.locator('summary').first().click();
      const match = page.locator('article.liga-match').first();
      await expect(match).toBeVisible();
      const notes = match.locator('details.liga-brought');
      if (!(await notes.evaluate((d) => d.open))) await notes.locator('summary').click();
      return match;
    };

    let match = await openFirstMatchNotes();
    const votesBefore = await match.locator('.liga-result').innerText();
    const boxes = match.locator('.liga-brought-input');
    await boxes.nth(0).fill('  UFO  ');
    await boxes.nth(1).fill('Abaca');
    await boxes.nth(1).press('Tab'); // leaving the box saves it
    await expect(match.locator('.liga-brought-summary')).toContainText('1 of');
    // a long, free-form note is accepted too: nothing is limited to the suggestions
    await boxes.nth(2).fill("Grandma's tin kettle");
    await boxes.nth(2).press('Tab');
    await expect(match.locator('.liga-brought-summary')).toContainText('2 of');

    // the summary card sums up what was noted over the confirmed matches
    await expect(page.getByRole('heading', { name: 'What they brought' })).toBeVisible();

    await page.reload();
    match = await openFirstMatchNotes();
    const after = match.locator('.liga-brought-input');
    await expect(after.nth(0)).toHaveValue('UFO');
    await expect(after.nth(1)).toHaveValue('Abaca');
    await expect(after.nth(2)).toHaveValue("Grandma's tin kettle");
    // the votes and the result are exactly as they were
    expect(await match.locator('.liga-result').innerText()).toBe(votesBefore);

    // clearing one box empties it for good and leaves the other box of that brewer alone
    await after.nth(0).fill('');
    await after.nth(0).press('Tab');
    await expect(after.nth(0)).toHaveValue('');
    await page.reload();
    match = await openFirstMatchNotes();
    await expect(match.locator('.liga-brought-input').nth(0)).toHaveValue('');
    await expect(match.locator('.liga-brought-input').nth(1)).toHaveValue('Abaca');
  });
});
