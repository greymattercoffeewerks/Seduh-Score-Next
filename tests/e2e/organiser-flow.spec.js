import { createEventViaUi } from './support/newEvent.js';
import { test, expect } from '@playwright/test';

// Proves the routing skeleton wired up in the 2026-08-29 app-wiring pass
// actually connects, end to end, against the REAL app (main.js/app/index.html)
// and a REAL local Supabase stack — not a mocked screen (src/main.test.js's
// own job) and not a demo harness with a fake client
// (cross-surface-countdown.spec.js's own job). Every organiser table is
// `authenticated`-only (20260821240000_grants.sql), so this signs in first,
// using supabase/seed.sql's fixed local-dev-only login — see that file's
// own header comment for why it exists.
//
// A fresh, uniquely-named event per run (not a fixed id) keeps this
// re-runnable against a persistent local stack without colliding with a
// previous run's leftover rows — this project deliberately has no
// `db reset`-per-test-run harness yet.

async function signIn(page) {
  await page.goto('/app/');
  await page.evaluate(async () => {
    const mod = await import('/src/core/supabaseClient.js');
    const client = mod.getSupabase();
    const { error } = await client.auth.signInWithPassword({
      email: 'organiser@local.test',
      password: 'local-dev-password',
    });
    if (error) throw new Error(`seed login failed: ${error.message}`);
  });
  await page.reload();
}

// A second/third `page.goto('/#/...')` call for a hash-only change from the
// SAME page proved unreliable in this environment (found running this file
// repeatedly: two live router/mountApp instances ended up racing for the
// same window's hashchange listener, and the DOM occasionally settled back
// on the wrong screen — not something the router's own resolveSeq staleness
// guard can fix, since that's scoped to ONE router instance, not two). A
// real user never triggers navigation this way either — they click a link
// or the app calls `location.hash =` — so driving further navigation the
// same way here, after ONE real page load, is both the reliable choice and
// the one that matches production usage.
async function navigateHash(page, hash) {
  await page.evaluate((h) => {
    location.hash = h;
  }, hash);
}

test.describe('organiser flow (real app, real local Supabase)', () => {
  // Serial, not parallel: these tests share one real, stateful local
  // Supabase stack (Realtime included) — found running this file with
  // Playwright's default parallel workers: three concurrent browser
  // contexts connecting to the same local Realtime service made the
  // live-routes test's own "NOT LIVE" badge intermittently miss its
  // default 5s expect timeout, purely from resource contention, not a
  // real app bug (confirmed: reliably passes alone). A shared backend
  // being hammered by concurrent test contexts is a real risk in CI too
  // (constrained runners), not just a local dev quirk.
  test.describe.configure({ mode: 'serial' });

  test('create an event, build a stage plan, register a roster, generate heats, and reach Timing', async ({
    page,
  }) => {
    test.setTimeout(60000);
    await signIn(page);

    const eventName = `E2E Wiring Test ${Date.now()}`;

    // --- Events screen: create ---
    await expect(page.locator('.app-shell-name')).toHaveText('Seduh Score');
    await expect(page.locator('.events-org-eyebrow')).toHaveText('Local Dev Org');
    await createEventViaUi(page, eventName);

    // --- Event dashboard ---
    await expect(
      page
        .getByRole('navigation', { name: 'Sections', exact: true })
        .getByRole('link', { name: 'Event home' }),
    ).toBeVisible();
    await expect(page.getByText('No stage plan yet.')).toBeVisible();

    // --- Setup: build a one-stage plan ---
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Setup' })
      .click();
    await expect(page.getByRole('heading', { name: 'Stage plan' })).toBeVisible();
    await page.getByRole('button', { name: 'Add stage' }).click();
    await page.getByRole('button', { name: 'Save stage plan' }).click();
    await expect(page.getByText('Stage plan saved.')).toBeVisible();

    // --- Event home reflects the new stage ---
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await expect(page.getByText(/1st .* Preliminary/)).toBeVisible();
    const generateHeatsLink = page.getByRole('link', { name: 'Generate heats' });
    await expect(generateHeatsLink).toBeVisible();

    // --- Roster: register two cuppers ---
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Roster' })
      .click();
    await expect(page.getByRole('heading', { name: 'Roster' })).toBeVisible();
    for (const [name, phone] of [
      ['E2E Cupper One', '555-1001'],
      ['E2E Cupper Two', '555-1002'],
    ]) {
      await page.getByLabel('Name').fill(name);
      await page.getByLabel('Phone').fill(phone);
      await page.getByRole('button', { name: 'Register' }).click();
      await expect(page.getByText(`${name} registered.`)).toBeVisible();
    }

    // --- Heats: seed roster into the stage, generate, and reach Timing ---
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await page.getByRole('link', { name: 'Generate heats' }).click();
    await expect(page.getByRole('heading', { name: /Heat generation/ })).toBeVisible();
    await page.getByRole('button', { name: 'Seed roster into this stage' }).click();
    await expect(page.getByText('E2E Cupper One').first()).toBeVisible();
    await page.getByRole('button', { name: 'Generate heats (random)' }).click();
    await expect(page.getByRole('heading', { name: 'Heat 1' })).toBeVisible();

    const timingLink = page.getByRole('link', { name: 'Time this heat' });
    await expect(timingLink).toBeVisible();
    await timingLink.click();
    await expect(page.getByRole('heading', { name: /^Timing — Heat 1$/ })).toBeVisible();
    // Proves timingRouteScreen.js's dispatch actually ran (not a dead
    // route/blank outlet) — the app-mode timing screen renders the full
    // roster it was handed, same as the manual QA pass this test mirrors.
    await expect(page.getByText('E2E Cupper One').first()).toBeVisible();
    await expect(page.getByText('E2E Cupper Two').first()).toBeVisible();
  });

  test('a write made while offline queues locally, shows as "not synced" in the sync panel, and auto-flushes once the network genuinely returns — no further user action needed', async ({
    page,
  }) => {
    // Phase 6 offline soak, real end-to-end proof of the two gaps found
    // scoping it: (1) syncState.js's three-state sync panel logic existed
    // and was tested, but had zero UI consumers anywhere — an organiser had
    // no visual indication a write was queued and unsynced; (2) nothing
    // ever retried a queue left behind by a dropped connection except the
    // organiser's own next write action (D4: "local-first with
    // sync-on-reconnect" was documented but not actually wired). Both are
    // now closed in appShell.js/main.js; this drives the REAL browser's
    // network condition (page.context().setOffline), not a mocked
    // navigator.onLine, so a false-positive from an incomplete mock can't
    // hide behind it.
    test.setTimeout(60000);
    await signIn(page);

    const eventName = `E2E Offline Soak ${Date.now()}`;
    await createEventViaUi(page, eventName);
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Setup' })
      .click();
    await page.getByRole('button', { name: 'Add stage' }).click();
    await page.getByRole('button', { name: 'Save stage plan' }).click();
    await expect(page.getByText('Stage plan saved.')).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Roster' })
      .click();
    // Two cuppers, not one — random heat generation refuses a heat below
    // its own minimum size (2); a single-cupper roster was found the hard
    // way to leave this test stuck on a "partition: n (1) is below the
    // minimum heat size (2)" error banner instead of ever reaching Timing.
    // Unique per run (Date.now()-suffixed, same idea as eventName above) —
    // core/registry.js's own dedup-by-identity logic was found, running
    // this test repeatedly, to silently MERGE a fixed name+phone into a
    // pre-existing person from an earlier run of this exact test rather
    // than registering a fresh one, so a fixed "Offline Soak Cupper
    // One"/"555-2001" pair across reruns doesn't reliably produce two new
    // roster entries. Phones are complete 7-digit Brunei numbers (core/phone.js accepts nothing shorter), so
    // the unique part is zero-padded to four digits.
    const uniq = Date.now();
    for (const [name, phone] of [
      [`Offline Soak Cupper One ${uniq}`, `555-${String(uniq % 10000).padStart(4, '0')}`],
      [`Offline Soak Cupper Two ${uniq}`, `555-${String((uniq + 1) % 10000).padStart(4, '0')}`],
    ]) {
      await page.getByLabel('Name').fill(name);
      await page.getByLabel('Phone').fill(phone);
      await page.getByRole('button', { name: 'Register' }).click();
      await expect(page.getByText(`${name} registered.`)).toBeVisible();
    }
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await page.getByRole('link', { name: 'Generate heats' }).click();
    await page.getByRole('button', { name: 'Seed roster into this stage' }).click();
    await expect(page.getByText(`Offline Soak Cupper One ${uniq}`).first()).toBeVisible();
    await page.getByRole('button', { name: 'Generate heats (random)' }).click();
    await expect(page.getByRole('heading', { name: 'Heat 1' })).toBeVisible();
    await page.getByRole('link', { name: 'Time this heat' }).click();
    await expect(page.getByRole('heading', { name: /^Timing — Heat 1$/ })).toBeVisible();
    const startButton = page.getByRole('button', { name: 'Start heat' });
    await expect(startButton).toBeVisible();

    const syncPanel = page.locator('.app-shell-sync');
    // A generous timeout — the panel starts empty ("off") until its
    // mount-time refreshSync() resolves against real IndexedDB.
    await expect(syncPanel).toHaveText('Synced', { timeout: 10000 });
    // The status is a one-line chip in the header, so the sticky header must be the same height
    // in every status — a taller header mid-heat shifts the Stop buttons under a judge's finger.
    const headerHeight = () =>
      page.locator('.app-shell-header').evaluate((el) => el.getBoundingClientRect().height);
    const syncedHeaderHeight = await headerHeight();
    // ...and at this width the header is the left rail, which is the viewport's height (it sits beside the page,
    // so a status change cannot push the Start/Stop buttons down).
    expect(syncedHeaderHeight).toBe(page.viewportSize().height);
    await expect(page.getByText('Synced', { exact: true }).first()).toBeVisible();

    await page.context().setOffline(true);
    await startButton.click();
    // On a stack that already holds another live event (left by an earlier run), the first tap asks before
    // it replaces that event (T-TEN event-selection guard); a second tap goes on.
    const replaceButton = page.getByRole('button', { name: 'Replace it and start heat' });
    if (await replaceButton.isVisible()) await replaceButton.click();
    // Genuinely offline, not just a failed write: the render cycle that
    // follows a Start-heat attempt reloads heat state fresh from the
    // server (to check whether it actually landed) — offline, that reload
    // fails too, so the feedback region shows the generic save-failed
    // message (errors.js's own describeError() fallback), not the more
    // specific "hasn't synced yet" wording that only applies when a reload
    // succeeds but shows a stale write (found writing this test). What
    // actually matters here — the write queued and is retryable, not
    // silently dropped or falsely reported as successful — is what the
    // next two assertions prove directly against the outbox's own state.
    await expect(page.getByText('Something went wrong saving that — try again.')).toBeVisible({
      timeout: 20000,
    });
    // Names the stuck operation type ("starting a heat"), not the generic
    // "retrying failed" wording (ROADMAP.md gap, closed 2026-09-11 —
    // core/appShell.js's operationLabels map) — attempts > 0 after even ONE
    // failed flush pass already counts as a stuck operation per
    // computeSyncState()'s own definition; there's no intermediate "still
    // trying, not stuck yet" state. (2 pending), not 1 — since 2026-09-04's
    // automatic-publish wiring, a successful start_heat call also enqueues a
    // publish_live_session operation right behind it (liveSession.js's own
    // publishLiveSession()); offline, that second operation queues too,
    // exactly like start_heat itself, rather than being silently dropped —
    // proving the publish genuinely survives being offline, not just the
    // primary write. start_heat is the one actually named here, not
    // publish_live_session — it's first in FIFO order, and the outbox halts
    // on the first failure, so it's the one the flush actually attempted.
    await expect(syncPanel).toHaveText('Not synced — starting a heat failed (2 pending)', {
      timeout: 10000,
    });
    // The visible chip is the short form, the header has not moved, and tapping the chip opens
    // the full sentence as an overlay (still no change to the header's height).
    // ("Sync failing", not "Not synced": start_heat has a failed attempt on record, so it is stuck.)
    const chip = page.getByRole('button', { name: 'Sync failing (2)' });
    await expect(chip).toBeVisible();
    expect(await headerHeight()).toBe(syncedHeaderHeight);
    // Opening the panel must not move what is underneath the header — the Start/Stop buttons.
    const startBefore = await startButton.boundingBox();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(await syncPanel.evaluate((el) => el.getBoundingClientRect().width)).toBeGreaterThan(200);
    expect(await headerHeight()).toBe(syncedHeaderHeight);
    expect(await startButton.boundingBox()).toEqual(startBefore);
    await page.keyboard.press('Escape');
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await expect(chip).toBeFocused();
    // The same on a phone, where the header used to wrap onto three rows.
    await page.setViewportSize({ width: 360, height: 800 });
    const phoneStuckHeight = await headerHeight();
    expect(phoneStuckHeight).toBeLessThan(140);

    // The actual reconnect — a real browser-level network condition change,
    // not a synthetic 'online' Event dispatch, so this also proves Chromium
    // itself fires a genuine 'online' event on this transition that
    // main.js's own listener catches.
    await page.context().setOffline(false);
    // No further page interaction below — the whole point being proven is
    // that NOTHING else needs to happen for this to resolve on its own.
    // Timeout comfortably covers appShell.js's own 3s poll interval plus
    // the retried RPC's real round trip against the local Supabase stack.
    await expect(syncPanel).toHaveText('Synced', { timeout: 15000 });
    await expect(page.locator('button.app-shell-sync-chip')).toBeHidden();
    expect(await headerHeight()).toBe(phoneStuckHeight);
    await page.setViewportSize({ width: 1440, height: 900 });
    expect(await headerHeight()).toBe(syncedHeaderHeight);

    // Reload and confirm the heat genuinely transitioned server-side, not
    // just that the panel LOOKS synced — the queued start_heat operation
    // must have actually landed once flushed.
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Timing — Heat 1$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start heat' })).not.toBeVisible();
    await expect(page.getByRole('button', { name: /Stop/ }).first()).toBeVisible();
  });

  // The event-selection guard: starting a heat puts THIS event on the venue screens, so when another event of
  // the organisation is already there, the organiser is told and asked before it is replaced.
  test('starting a heat asks before it replaces another live event, and the screens follow only after the second tap', async ({
    page,
  }) => {
    test.setTimeout(90000);
    await signIn(page);
    const SEEDED = '10c8c375-afe6-41c7-a54e-ffaa15429612';
    const uniq = Date.now();

    // Another event of the organisation is live (what an earlier heat would have done).
    const otherName = `E2E Live Elsewhere ${uniq}`;
    const otherEventId = await page.evaluate(
      async ({ orgId, name }) => {
        const { createEvent } = await import('/src/core/events.js');
        const { getSupabase } = await import('/src/core/supabaseClient.js');
        const client = getSupabase();
        const event = await createEvent(
          orgId,
          { format: 'cup_taster', name, eventDate: '2026-10-13', city: 'Bandar', isTest: false },
          client,
        );
        const { error } = await client.rpc('publish_session', {
          p_operation_id: crypto.randomUUID(),
          p_org_id: orgId,
          p_event_id: event.id,
          p_format: 'cup_taster',
          p_is_test: false,
          p_payload: { stage: null, standings: [], eventName: name },
          p_snapshot_at: new Date().toISOString(),
        });
        if (error) throw new Error(`publish_session failed: ${error.message}`);
        return event.id;
      },
      { orgId: SEEDED, name: otherName },
    );
    const liveEventId = () =>
      page.evaluate(async (orgId) => {
        const { findActiveLiveEventId } = await import('/src/core/publish.js');
        const { getSupabase } = await import('/src/core/supabaseClient.js');
        return findActiveLiveEventId(orgId, getSupabase());
      }, SEEDED);
    expect(await liveEventId()).toBe(otherEventId);

    // A second event, taken as far as a pending heat.
    const eventName = `E2E Take Over ${uniq}`;
    await page.reload();
    await createEventViaUi(page, eventName);
    const eventId = page.url().match(/events\/([0-9a-f-]{36})/)?.[1];
    expect(eventId).toBeTruthy();
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Setup' })
      .click();
    await page.getByRole('button', { name: 'Add stage' }).click();
    await page.getByRole('button', { name: 'Save stage plan' }).click();
    await expect(page.getByText('Stage plan saved.')).toBeVisible();
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await page
      .getByRole('navigation', { name: 'Event sections' })
      .getByRole('link', { name: 'Roster' })
      .click();
    for (const [name, phone] of [
      [`Take Over Cupper One ${uniq}`, `556-${String(uniq % 10000).padStart(4, '0')}`],
      [`Take Over Cupper Two ${uniq}`, `556-${String((uniq + 1) % 10000).padStart(4, '0')}`],
    ]) {
      await page.getByLabel('Name').fill(name);
      await page.getByLabel('Phone').fill(phone);
      await page.getByRole('button', { name: 'Register' }).click();
      await expect(page.getByText(`${name} registered.`)).toBeVisible();
    }
    await page
      .getByRole('navigation', { name: 'Sections', exact: true })
      .getByRole('link', { name: 'Event home' })
      .click();
    await page.getByRole('link', { name: 'Generate heats' }).click();
    await page.getByRole('button', { name: 'Seed roster into this stage' }).click();
    await page.getByRole('button', { name: 'Generate heats (random)' }).click();
    await expect(page.getByRole('heading', { name: 'Heat 1' })).toBeVisible();
    await page.getByRole('link', { name: 'Time this heat' }).click();
    await expect(page.getByRole('heading', { name: /^Timing — Heat 1$/ })).toBeVisible();

    // Said up front, naming the event that is on the screens.
    await expect(page.locator('.take-over-warning')).toContainText(
      `“${otherName}” is on the venue screens`,
    );

    // The status line is a live region, so it must be RENDERED while empty (an announcement into a display:none region
    // is often not spoken), yet take no space.
    const statusBox = await page.locator('.timing-screen .screen-feedback').evaluate((el) => ({
      display: getComputedStyle(el).display,
      position: getComputedStyle(el).position,
      height: el.getBoundingClientRect().height,
    }));
    expect(statusBox.display).not.toBe('none');
    // The shared empty-region rule (src/ui/tokens/components.css) takes the node out of the flow and clips it to one
    // pixel, so it adds no room and no flex gap; an in-flow node of height 0 would be as good for this assertion.
    expect(statusBox.height).toBeLessThanOrEqual(1);
    expect(statusBox.position === 'absolute' || statusBox.height === 0).toBe(true);
    // First tap: asks, starts nothing, the other event stays live. Cancel is not on screen until then.
    const start = page.getByRole('button', { name: 'Start heat' });
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeHidden();
    await start.click();
    const replace = page.getByRole('button', { name: 'Replace it and start heat' });
    await expect(replace).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(await liveEventId()).toBe(otherEventId);

    // Cancel puts it back; asking again works the same way.
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('.timing-screen .screen-feedback')).toHaveText(
      'Start cancelled. Nothing has changed.',
    );
    await expect(page.getByRole('button', { name: 'Start heat' })).toBeVisible();
    expect(await liveEventId()).toBe(otherEventId);
    await page.getByRole('button', { name: 'Start heat' }).click();

    // Second tap goes on: the heat starts and THIS event is now the one on the venue screens.
    await replace.click();
    await expect(page.getByRole('heading', { name: 'Time remaining' })).toBeVisible({
      timeout: 20000,
    });
    await expect.poll(liveEventId, { timeout: 20000 }).toBe(eventId);
  });

  test('the projector and phone live routes render their own chrome, not the organiser shell', async ({
    page,
  }) => {
    await signIn(page);

    await navigateHash(page, '#/live/projector');
    await expect(page.locator('.app-shell-root')).toBeHidden();
    await expect(page.locator('.app-bare-root')).toBeVisible();

    await navigateHash(page, '#/live/phone');
    await expect(page.locator('.app-shell-root')).toBeHidden();
    // The phone view's own status badge — "Live" or "Not live" depending on
    // whether an earlier test in this serial file left an active live session
    // behind (its Start heat publishes one), so match either. This test used
    // to assert "NOT LIVE" and only ever passed because the phone view was
    // stuck on its initial "Connecting…" card (no session read yet) after a
    // projector -> phone switch in the same page: a reused, already-subscribed
    // realtime channel threw before the first read, and once that was fixed
    // the outgoing projector's unmount wiped the shared root. A working phone
    // view shows the badge for whatever the session really is.
    //
    // A generous, explicit timeout, not the 5s default — the first read is a
    // real round trip to a real Supabase stack, which can take longer than 5s
    // on CI's more resource-constrained runner.
    await expect(page.locator('.app-bare-root .viewer-badge')).toHaveText(/live/i, {
      timeout: 15000,
    });
    // ...and it must have actually left the initial "Connecting…" card. Not
    // redundant with the badge check: the badge renders DURING "Connecting…"
    // too (as "Not live", since no session has been read yet), so only this
    // proves the first read completed.
    await expect(page.getByText('Connecting…')).toBeHidden({ timeout: 15000 });
  });

  // T-TEN.D1: audience links that name the organiser, against the real database's public_org_by_slug.
  test('a slug-qualified audience link opens that organiser surfaces; a wrong slug says so; an old link still works', async ({
    page,
  }) => {
    await signIn(page);

    await navigateHash(page, '#/live/local-dev-org/phone');
    await expect(page.locator('.app-shell-root')).toBeHidden();
    await expect(page.locator('.app-bare-root .viewer-badge')).toHaveText(/live/i, {
      timeout: 15000,
    });
    await expect(page.getByText('Connecting…')).toBeHidden({ timeout: 15000 });

    await navigateHash(page, '#/live/local-dev-org/projector');
    await expect(page.locator('.app-bare-root .viewer-shell')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.app-bare-root')).toHaveAttribute('data-surface', 'stage');

    // A mistyped organiser is told so, on the phone and the projector, and never reads as "no event tonight".
    await navigateHash(page, '#/live/local-dev-orgg/phone');
    await expect(page.getByText('We couldn’t find that organiser')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('.app-bare-root .viewer-shell')).toHaveCount(0);
    await expect(page.getByText('Not live')).toHaveCount(0);

    // ...and the old slug-less link (the build's configured organisation) still opens a surface.
    await navigateHash(page, '#/live/phone');
    await expect(page.locator('.app-bare-root .viewer-badge')).toHaveText(/live/i, {
      timeout: 15000,
    });
    await expect(page.getByText('We couldn’t find that organiser')).toHaveCount(0);
  });

  // T-TEN.D4: the organiser is handed links that name their organisation, with a QR code for the phone view.
  test('the Events screen offers slug-qualified audience links and a QR code, and the phone link opens', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.locator('#events-heading')).toBeVisible();

    const card = page.locator('.audience-links-card');
    await expect(card.getByRole('heading', { name: 'Share with your audience' })).toBeVisible();
    const urls = await card.locator('.audience-links-url').allTextContents();
    expect(urls).toHaveLength(3);
    expect(urls.map((u) => u.split('#')[1])).toEqual([
      '/live/local-dev-org/phone',
      '/live/local-dev-org/projector',
      '/live/local-dev-org/splash',
    ]);
    // Absolute, so it can be pasted into a message: the page the organiser is on, plus the hash.
    expect(urls[0].startsWith(new URL(page.url()).origin)).toBe(true);
    // The links are a closed accordion. Open, the QR is a drawn picture, not an empty frame, and the card never overflows a phone.
    await card.locator('summary', { hasText: 'Phone view' }).click();
    await expect(card.locator('.audience-links-qr svg')).toBeVisible({ timeout: 15000 });
    await page.setViewportSize({ width: 360, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );

    // The organiser's own menu carries the same links, naming the organisation.
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    expect(
      await page
        .locator('.app-shell-link[target="_blank"]')
        .evaluateAll((links) => links.map((l) => l.getAttribute('href'))),
    ).toEqual([
      '#/live/local-dev-org/splash',
      '#/live/local-dev-org/projector',
      '#/live/local-dev-org/phone',
    ]);

    // The link the card shows really opens the phone surface.
    await navigateHash(page, '#' + urls[0].split('#')[1]);
    await expect(page.locator('.app-bare-root .viewer-badge')).toHaveText(/live/i, {
      timeout: 15000,
    });
  });

  // The audience is anonymous: the same links, with nobody signed in, prove the public door and the surfaces'
  // own reads work for the `anon` role through a real browser (pgTAP 037 covers the grants on their own).
  test('anonymous visitors: a slug link opens the surface, a wrong slug says so, and the page never asks anyone to sign in', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    // What the audience surfaces ask the database (T-TEN.D2): the narrow public_event_summary door, and never
    // the `events` table itself (which T-TEN.D6 closes to anonymous callers).
    const asked = [];
    page.on('request', (request) => asked.push(request.url()));
    try {
      await page.goto('/app/#/live/local-dev-org/phone');
      await expect(page.locator('.app-bare-root .viewer-badge')).toHaveText(/^(live|not live)$/i, {
        timeout: 15000,
      });
      await expect(page.locator('.app-shell-root')).toBeHidden();
      await expect(page.getByText('Opening this link…')).toHaveCount(0);

      await page.goto('/app/#/live/local-dev-org/projector');
      await expect(page.locator('.app-bare-root .viewer-shell')).toBeVisible({ timeout: 15000 });
      // (the splash screen always reads the current event; the projector only does while no live session
      // already proves there is one)
      const summary = page.waitForResponse(
        (response) => response.url().includes('/rest/v1/rpc/public_event_summary'),
        { timeout: 15000 },
      );
      await page.goto('/app/#/live/local-dev-org/splash');
      await expect(page.locator('.app-bare-root .splash-content')).toBeVisible({ timeout: 15000 });
      // the door must actually ANSWER (a missing function or grant would be a 4xx the screen swallows)
      const response = await summary;
      expect(response.ok()).toBe(true);
      expect(Array.isArray(await response.json())).toBe(true);

      await page.goto('/app/#/live/no-such-organiser/phone');
      await expect(page.getByText('We couldn’t find that organiser')).toBeVisible({
        timeout: 15000,
      });
      await expect(page.getByRole('heading', { name: /sign in/i })).toHaveCount(0);

      // a link with a broken percent-escape is not a blank page
      await page.goto('/app/#/live/100%/phone');
      await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible({
        timeout: 15000,
      });
      // ...and, over the whole visit, the `events` table itself was never asked (checked last, after the
      // surfaces were left, so a read fired late would still count)
      expect(asked.filter((url) => /\/rest\/v1\/events(\?|$)/.test(url))).toEqual([]);
    } finally {
      await context.close();
    }
  });

  // T-TEN.D3: the public archive says whose event each result is (the name is stamped by the database on
  // publish, whatever the publisher sent), and the printable sheet asks for ONE event, not the whole archive.
  test('the public results archive names the organiser the database stamped, and the sheet reads one event', async ({
    page,
    browser,
  }) => {
    await signIn(page);
    const SEEDED = '10c8c375-afe6-41c7-a54e-ffaa15429612';
    const eventId = await page.evaluate(async (orgId) => {
      const { createEvent } = await import('/src/core/events.js');
      const { publishEventResults } = await import('/src/core/publicResults.js');
      const { getSupabase } = await import('/src/core/supabaseClient.js');
      const client = getSupabase();
      const event = await createEvent(
        orgId,
        {
          format: 'cup_taster',
          name: 'D3 Attribution Cup',
          eventDate: '2026-10-12',
          city: 'Bandar',
          isTest: false,
        },
        client,
      );
      await publishEventResults(
        orgId,
        event.id,
        {
          format: 'cup_taster',
          eventName: 'D3 Attribution Cup',
          city: 'Bandar',
          eventDate: '2026-10-12',
          competitors: 2,
          rounds: 1,
          winningTimeSecs: 100,
          podium: [{ rank: 1, name: 'Alex', cafe: null, correct: 3, total: 7 }],
          // a publisher cannot choose whose event it looks like: the database replaces this
          org_name: 'Someone Else Entirely',
        },
        client,
      );
      return event.id;
    }, SEEDED);

    const context = await browser.newContext();
    const visitor = await context.newPage();
    const asked = [];
    visitor.on('request', (request) => asked.push(request.url()));
    try {
      await visitor.goto('/results/');
      await expect(visitor.locator('.results-latest-meta')).toContainText(
        'Organised by Local Dev Org',
        { timeout: 15000 },
      );
      await expect(visitor.locator('body')).not.toContainText('Someone Else Entirely');

      asked.length = 0;
      await visitor.goto(`/results/?sheet=${eventId}`);
      await expect(visitor.locator('.results-sheet-title')).toHaveText('D3 Attribution Cup', {
        timeout: 15000,
      });
      await expect(visitor.locator('.results-sheet-meta')).toContainText(
        'Organised by Local Dev Org',
      );
      const reads = asked.filter((url) => url.includes('/rest/v1/public_results'));
      expect(reads.length).toBeGreaterThan(0);
      for (const url of reads) expect(url).toContain(`event_id=eq.${eventId}`);
    } finally {
      await context.close();
      await page.evaluate(
        async ({ orgId, id }) => {
          const { unpublishEventResults } = await import('/src/core/publicResults.js');
          const { getSupabase } = await import('/src/core/supabaseClient.js');
          await unpublishEventResults(orgId, id, getSupabase());
        },
        { orgId: SEEDED, id: eventId },
      );
    }
  });

  test('an unknown route shows an inline "Page not found" with a link back to events', async ({
    page,
  }) => {
    await signIn(page);
    // Wait for the events screen's own async load to fully settle before
    // navigating away — see navigateHash()'s sibling finding below;
    // navigating before it settles hits a real, separately-tracked race
    // (a slow-resolving screen's OWN internal render() isn't gated by the
    // router's staleness guard, only the router's `current` bookkeeping
    // is), not something this route-dispatch test is meant to exercise.
    await expect(page.locator('#events-heading')).toBeVisible();
    await navigateHash(page, '#/this/route/does/not/exist');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Back to events' })).toBeVisible();
  });

  test('the organiser menu is a drawer below 1024px and the left rail from 1024px up', async ({
    page,
  }) => {
    // media queries can't be evaluated by the jsdom unit tests, so nothing
    // else guards this cut-over.
    await signIn(page);
    await expect(page.locator('#events-heading')).toBeVisible();
    const toggle = page.getByRole('button', { name: 'Menu', exact: true });

    for (const width of [360, 731, 1023]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(toggle).toBeVisible();
      // Collapsed by default: the nav links stay out of reach until opened.
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByRole('link', { name: 'Splash screen' })).toBeHidden();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        `no horizontal overflow at ${width}px`,
      ).toBe(true);
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('link', { name: 'Splash screen' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
      // The drawer leaves the Menu button uncovered (to close it), never scrolls sideways, and the page
      // behind it does not either.
      const drawer = await page.evaluate(() => {
        const panel = document.querySelector('.app-shell-nav-panel');
        const box = panel.getBoundingClientRect();
        return {
          width: box.width,
          right: box.right,
          sideways: panel.scrollWidth - panel.clientWidth,
          page: document.documentElement.scrollWidth - innerWidth,
        };
      });
      expect(drawer.sideways, `drawer scrolls sideways at ${width}px`).toBeLessThanOrEqual(0);
      expect(
        drawer.page,
        `page scrolls sideways with the drawer open at ${width}px`,
      ).toBeLessThanOrEqual(0);
      expect(drawer.right, `drawer covers the Menu button at ${width}px`).toBeLessThanOrEqual(
        width - 72,
      );
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    }

    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(toggle).toBeHidden();
    await expect(page.getByRole('link', { name: 'Splash screen' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    const rail = await page.evaluate(() => {
      const header = document.querySelector('.app-shell-header').getBoundingClientRect();
      const nav = document.querySelector('.app-shell-nav').getBoundingClientRect();
      const auth = document.querySelector('.app-shell-auth').getBoundingClientRect();
      const outlet = document.querySelector('.app-shell-outlet').getBoundingClientRect();
      return {
        headerLeft: header.left,
        headerWidth: header.width,
        headerHeight: header.height,
        navLeft: nav.left,
        authBottom: auth.bottom,
        authAboveNavBottom: auth.top < nav.bottom,
        outletLeft: outlet.left,
        overflow: document.documentElement.scrollWidth - innerWidth,
        innerHeight,
      };
    });
    // A column on the left, the page beside it (not under it), the account at its foot.
    expect(rail.headerLeft).toBe(0);
    expect(rail.headerWidth).toBeLessThan(300);
    expect(rail.headerHeight).toBe(rail.innerHeight);
    expect(rail.outletLeft).toBeGreaterThanOrEqual(rail.headerWidth - 1);
    expect(rail.authAboveNavBottom).toBe(false);
    expect(rail.authBottom).toBeLessThanOrEqual(rail.innerHeight);
    expect(rail.overflow).toBeLessThanOrEqual(0);
  });

  test('the menu at tablet widths shows a "Menu" label and opens as a left drawer, and keyboard focus survives crossing the 1024px breakpoint', async ({
    page,
  }) => {
    await signIn(page);
    await expect(page.locator('#events-heading')).toBeVisible();
    const toggle = page.getByRole('button', { name: 'Menu', exact: true });
    const label = page.locator('.app-shell-nav-toggle-label');

    // Phone: the compact icon-only button. Tablet: a visible "Menu" label.
    await page.setViewportSize({ width: 360, height: 800 });
    await expect(toggle).toBeVisible();
    await expect(label).toBeHidden();
    await page.setViewportSize({ width: 900, height: 800 });
    await expect(label).toBeVisible();
    await expect(label).toHaveText('Menu');

    // The open panel at 900px is a drawer on the left: the links are one column (the same left edge, one under
    // another), it is as tall as the screen, and no wider than 18rem (288px).
    await toggle.click();
    const layout = await page.evaluate(async () => {
      // The drawer slides in: measure it where it comes to rest, not part-way.
      const panelNode = document.querySelector('.app-shell-nav-panel');
      await Promise.all(panelNode.getAnimations().map((a) => a.finished.catch(() => {})));
      const rects = [...document.querySelectorAll('.app-shell-nav a')].map((a) =>
        a.getBoundingClientRect(),
      );
      const panel = document.querySelector('.app-shell-nav-panel').getBoundingClientRect();
      const auth = document.querySelector('.app-shell-auth').getBoundingClientRect();
      return {
        linkCount: rects.length,
        leftSpread: Math.max(...rects.map((r) => r.left)) - Math.min(...rects.map((r) => r.left)),
        stacked: rects.every((r, i) => i === 0 || r.top >= rects[i - 1].bottom - 1),
        panelLeft: panel.left,
        panelWidth: panel.width,
        panelHeight: panel.height,
        authTop: auth.top,
        lastLinkBottom: rects[rects.length - 1].bottom,
        innerHeight,
      };
    });
    expect(layout.linkCount).toBeGreaterThan(1);
    expect(layout.leftSpread).toBeLessThan(2);
    expect(layout.stacked).toBe(true);
    expect(layout.panelLeft).toBe(0);
    expect(layout.panelWidth).toBeLessThanOrEqual(289);
    expect(layout.panelHeight).toBe(layout.innerHeight);
    // The account sits under the links, at the foot.
    expect(layout.authTop).toBeGreaterThanOrEqual(layout.lastLinkBottom);
    await toggle.click();

    // Focus on the toggle when the rail appears lands on the first link...
    await page.setViewportSize({ width: 1023, height: 800 });
    await toggle.click();
    await expect(toggle).toBeFocused();
    await page.setViewportSize({ width: 1024, height: 800 });
    await expect(toggle).toBeHidden();
    await expect(page.locator('.app-shell-nav a').first()).toBeFocused();

    // ...and focus on a nav link when it collapses returns to the toggle.
    await page.setViewportSize({ width: 1023, height: 800 });
    await expect(toggle).toBeVisible();
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  // T-TEN.C3: which organisation the console is working in, in the header. The seeded login belongs to one
  // organisation; the second is added by answering my_orgs() in the browser, which is all the client sees.
  // Everything else (the sign-in, the event, RLS) is real.
  const SEEDED_ORG = '10c8c375-afe6-41c7-a54e-ffaa15429612';
  async function answerMyOrgs(page, extra, seededName = 'Local Dev Org') {
    const orgs = [
      { org_id: SEEDED_ORG, name: seededName, slug: 'local-dev-org', role: 'owner' },
      ...extra,
    ];
    await page.route('**/rest/v1/rpc/my_orgs', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(orgs) }),
    );
  }
  const SECOND_ORG = {
    org_id: '10c8c375-afe6-41c7-a54e-ffaa15429699',
    name: 'Greymatter Coffee Werks Roasters and Cafe Limited',
    slug: 'greymatter-coffee-werks',
    role: 'organiser',
  };

  // Which organisation the console starts in, as the person's last choice remembered on this device: the
  // faked second organisation sorts first, so without this every test starts in it.
  async function startInOrg(page, orgId) {
    await page.evaluate(async (id) => {
      const mod = await import('/src/core/supabaseClient.js');
      const { data } = await mod.getSupabase().auth.getSession();
      localStorage.setItem(`seduh.activeOrg.${data.session.user.id}`, id);
    }, orgId);
  }

  // The header with and without the organisation slot (display:none on the slot is the "without": the
  // slot adds no height, moves no chip, adds no sideways scroll). The slot's own readability is checked
  // separately: a slot squeezed to a few letters would pass the comparison and still fail its job.
  async function measureHeader(page) {
    return page.evaluate(() => {
      const header = document.querySelector('.app-shell-header').getBoundingClientRect();
      const chip = [...document.querySelectorAll('.app-shell-sync-chip')].find(
        (node) => node.getBoundingClientRect().width > 0,
      );
      const chipBox = chip?.getBoundingClientRect();
      const slot = document.querySelector('.app-shell-org').getBoundingClientRect();
      return {
        header: Math.round(header.height),
        topBar: window.innerWidth < 1024,
        chip: chipBox ? [Math.round(chipBox.left), Math.round(chipBox.top)] : null,
        slotWidth: Math.round(slot.width),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
  }
  async function expectSlotChangesNothing(page, where, { minSlotWidth = 100 } = {}) {
    const withSlot = await measureHeader(page);
    await page.locator('.app-shell-org').evaluate((node) => (node.style.display = 'none'));
    const withoutSlot = await measureHeader(page);
    await page.locator('.app-shell-org').evaluate((node) => node.style.removeProperty('display'));
    expect(withSlot.header, `header height ${where}`).toBe(withoutSlot.header);
    // In the rail the slot is a row above the chip (a column), so only the top bar keeps the chip in place.
    if (withSlot.topBar) {
      expect(withSlot.chip, `sync chip position ${where}`).toEqual(withoutSlot.chip);
    }
    expect(withSlot.overflow, `sideways scroll ${where}`).toBeLessThanOrEqual(0);
    if (minSlotWidth) {
      expect(withSlot.slotWidth, `organisation slot width ${where}`).toBeGreaterThanOrEqual(
        minSlotWidth,
      );
    }
  }

  const PAGES = [
    ['the events list', '#/events'],
    ['an event', '#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01'],
  ];
  const WIDTHS = [360, 639, 640, 900, 1023, 1024, 1440];

  for (const [label, extra] of [
    ['one organisation', []],
    ['two organisations (a long name)', [SECOND_ORG]],
  ]) {
    test(`the organisation name in the header never changes its height or moves the sync chip, and stays readable — ${label}`, async ({
      page,
    }) => {
      await answerMyOrgs(page, extra);
      await signIn(page);
      for (const [pageLabel, hash] of PAGES) {
        await page.goto(`/app/${hash}`);
        await expect(page.locator('.app-shell-org')).toBeVisible();
        if (hash !== '#/events') {
          await expect(page.locator('.app-shell-breadcrumb')).toHaveText('Jakarta Cup Tasters #09');
          await expect(page.locator('.app-shell-sync-chip-live')).toBeVisible();
        }
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 800 });
          await expectSlotChangesNothing(page, `on ${pageLabel} at ${width}px`);
          // Below the inline-nav breakpoint the menu opens as a panel: the slot sits outside it, and
          // the header's own row must not change when it opens either.
          const toggle = page.locator('.app-shell-nav-toggle');
          if (await toggle.isVisible()) {
            await toggle.click();
            await expectSlotChangesNothing(page, `on ${pageLabel} at ${width}px, menu open`);
            // The full name is readable in the menu, on its own wrapping line.
            await expect(page.locator('.app-shell-org-full')).toContainText('Organisation:');
            await toggle.click();
          }
        }
      }
    });
  }

  test('a long email, a pending sync chip and a long organisation name still leave the header as it was', async ({
    page,
  }) => {
    // The event's own organisation is the active one (so opening the event moves nothing) and carries the
    // long name; the second organisation is short and sorts last.
    await answerMyOrgs(
      page,
      [{ ...SECOND_ORG, name: 'Zebra Beans', slug: 'zebra-beans' }],
      SECOND_ORG.name,
    );
    await signIn(page);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await expect(page.locator('.app-shell-sync-chip-live')).toBeVisible();
    // A real unsynced change makes the chip a "Not synced" pill.
    await page.evaluate(async () => {
      const outbox = await import('/src/core/outbox.js');
      await outbox.enqueueOperation('layout_probe', {});
    });
    await expect(
      page.locator('.app-shell-sync-chip-pending, .app-shell-sync-chip-stuck'),
    ).toBeVisible({
      timeout: 8000,
    });
    await page.locator('.app-shell-auth-email').evaluate((node) => {
      node.textContent = 'a.very.long.organiser.address.for.testing@example-roastery.com';
    });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      // The slot may be squeezed hard by a 61-character email on a laptop; layout is what is asserted.
      await expectSlotChangesNothing(page, `with a long email and a pending chip at ${width}px`, {
        minSlotWidth: 0,
      });
    }
  });

  test("another account's unsynced change is reported, left alone by a flush, and does not change the header", async ({
    page,
  }) => {
    await answerMyOrgs(page, [SECOND_ORG]);
    await signIn(page);
    await startInOrg(page, SEEDED_ORG);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await page.reload();
    await expect(page.locator('.app-shell-sync-chip-live')).toBeVisible();
    // A change queued on this device by somebody else (T-TEN.C6), as a previous account would have left it.
    await page.evaluate(async () => {
      const db = await import('/src/core/db.js');
      await db.outboxPut({
        id: 'someone-elses-change',
        type: 'layout_probe',
        payload: {},
        userId: 'a-different-account',
        orgId: null,
        createdAt: Date.now(),
        attempts: 0,
        lastError: null,
      });
    });
    const chip = page.locator('.app-shell-sync-chip-pending');
    await expect(chip).toBeVisible({ timeout: 8000 });
    await expect(chip).toHaveText('Unsent (1 other)');
    await chip.click();
    await expect(page.locator('.app-shell-sync')).toHaveText(
      '1 unsynced change from another account. Sign in as that account to send it.',
    );
    // A flush for the signed-in account runs nothing of it: no attempt counted, no error recorded, not removed.
    const left = await page.evaluate(async () => {
      const outbox = await import('/src/core/outbox.js');
      const db = await import('/src/core/db.js');
      await outbox.flushOutbox({});
      return (await db.outboxListAll()).map((o) => [o.id, o.attempts, o.lastError]);
    });
    expect(left).toEqual([['someone-elses-change', 0, null]]);
    await page.locator('.app-shell-sync-chip-pending').click();
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await expectSlotChangesNothing(page, `with another account's change waiting at ${width}px`, {
        minSlotWidth: 0,
      });
    }
  });

  test('signing out with an unsynced change warns under the header without moving anything, at every width, and pressing it again signs out', async ({
    page,
  }) => {
    await signIn(page);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await expect(page.locator('.app-shell-sync-chip-live')).toBeVisible();
    // This account's own unsynced change (it is queued in the signed-in account's own organisation).
    await page.evaluate(async () => {
      const outbox = await import('/src/core/outbox.js');
      await outbox.enqueueOperation('layout_probe', {});
    });
    await expect(page.locator('.app-shell-sync-chip-pending')).toBeVisible({ timeout: 8000 });
    const WARNING_WIDTHS = [320, 360, 640, 900, 1023, 1024, 1600];
    for (const width of WARNING_WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      const toggle = page.locator('.app-shell-nav-toggle');
      const menuOpen = await toggle.isVisible();
      if (menuOpen) await toggle.click();
      const signOut = page.getByRole('button', { name: /^Sign out/ });
      const before = await page.locator('.app-shell-header').boundingBox();
      await signOut.click();
      const notice = page.locator('.app-shell-org-notice');
      await expect(notice).toContainText('1 change has not been sent yet');
      await expect(notice).toBeVisible();
      const after = await page.locator('.app-shell-header').boundingBox();
      expect(after.height, `header height at ${width}px`).toBe(before.height);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBeLessThanOrEqual(0);
      // withdraw it again (tap elsewhere) before the next width
      await page.locator('.app-shell-outlet').click({ position: { x: 5, y: 5 }, force: true });
      await expect(page.locator('.app-shell-org-notice')).not.toHaveClass(
        /app-shell-org-notice-open/,
      );
      if (menuOpen && (await toggle.getAttribute('aria-expanded')) === 'true') await toggle.click();
    }
    // The change was never touched by asking.
    const kept = await page.evaluate(async () => {
      const db = await import('/src/core/db.js');
      return (await db.outboxListAll()).length;
    });
    expect(kept).toBe(1);
    // Second press signs out, and the change stays on the device for this account.
    await page.setViewportSize({ width: 1600, height: 800 });
    await page.getByRole('button', { name: /^Sign out/ }).click();
    await expect(page.locator('.app-shell-org-notice')).toContainText('press Sign out again');
    await page.waitForTimeout(700); // past the double-tap guard
    await page.getByRole('button', { name: /^Sign out/ }).click();
    await expect(page.getByRole('heading', { name: /sign in/i }).first()).toBeVisible({
      timeout: 10000,
    });
    const keptAfter = await page.evaluate(async () => {
      const db = await import('/src/core/db.js');
      return (await db.outboxListAll()).length;
    });
    expect(keptAfter).toBe(1);
  });

  // T-TEN.C7: an event URL carries no organisation. Opening one that belongs to another of the person's
  // organisations moves the console to that organisation (and says so), never showing it under the wrong
  // organisation's name. The seeded event is in the real organisation; the faked second one sorts first, so
  // it is the active one until the link is opened.
  test("a link to an event in the person's other organisation switches to it, says so, and opens the event", async ({
    page,
  }) => {
    await answerMyOrgs(page, [SECOND_ORG]);
    await signIn(page);
    await page.goto('/app/#/events');
    const select = page.getByRole('combobox', { name: 'Organisation' });
    await expect(select).toHaveValue(SECOND_ORG.org_id);
    await expect(page.locator('.app-shell-outlet h1').first()).toBeFocused();

    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    const notice = page.locator('#app-shell-org-notice');
    await expect(notice).toHaveText(
      'Now working in Local Dev Org, the organisation this event belongs to.',
    );
    await expect(page.locator('.app-shell-org-notice-open')).toBeVisible();
    await expect(select).toHaveValue(SEEDED_ORG);
    // still on the event, which is the real one
    expect(new URL(page.url()).hash).toContain('#/events/7c2b6a2a');
    await expect(page.locator('.app-shell-sync-chip-live')).toBeVisible();
    await expect(page.locator('.app-shell-outlet h1').first()).toBeVisible();
    // a tap anywhere puts the notice away; the organisation stays
    // remembered on this device, so a reload on a slow connection need not wait for the question again
    const remembered = await page.evaluate(async () => {
      const db = await import('/src/core/db.js');
      return db.cacheGet('eventOrg:7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    });
    expect(remembered).toBe(SEEDED_ORG);
    // Escape puts the notice away, from wherever focus is
    await page.keyboard.press('Escape');
    await expect(page.locator('.app-shell-org-notice-open')).toHaveCount(0);
    await expect(select).toHaveValue(SEEDED_ORG);
    // The event screen was built for the organisation the link moved to, so choosing the other one now is a
    // real change: it goes to that organisation's Events list (not left showing this organisation's event).
    await select.selectOption(SECOND_ORG.org_id);
    await expect(page.locator('#app-shell-org-notice')).toContainText('Now working in');
    expect(new URL(page.url()).hash).toBe('#/events');
    await expect(select).toHaveValue(SECOND_ORG.org_id);
  });

  test("a link to an event in an organisation the person is not part of says 'Page not found' and changes nothing", async ({
    page,
  }) => {
    // The client is told the person is in two organisations, neither of which is the one the event is in.
    const OTHER = {
      ...SECOND_ORG,
      org_id: '10c8c375-afe6-41c7-a54e-ffaa15429698',
      name: 'Another Org',
      slug: 'another-org',
    };
    await page.route('**/rest/v1/rpc/my_orgs', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([SECOND_ORG, OTHER]),
      }),
    );
    await signIn(page);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Organisation' })).toHaveValue(OTHER.org_id);
    await expect(page.locator('.app-shell-org-notice-open')).toHaveCount(0);
  });

  test('with two organisations the header offers a select: choosing the other switches, announces it (and the announcement stays), and moves focus to the new screen', async ({
    page,
  }) => {
    await answerMyOrgs(page, [SECOND_ORG]);
    await signIn(page);
    await startInOrg(page, SEEDED_ORG);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await page.reload();
    const select = page.getByRole('combobox', { name: 'Organisation' });
    await expect(select).toBeVisible();
    // The remembered organisation is active (it is the event's own), and the select is described before use.
    await expect(select).toHaveValue(SEEDED_ORG);
    await expect(select).toHaveAccessibleDescription(
      'Choosing another organisation switches to it straight away.',
    );
    // Let the screen finish loading (it moves focus into itself) BEFORE the person uses the control,
    // as a person would: a switch made while the first screen is still loading hides the focus move.
    await expect(page.locator('.app-shell-outlet h1').first()).toBeFocused();

    await select.focus();
    await select.selectOption(SECOND_ORG.org_id);
    const notice = page.locator('#app-shell-org-notice');
    await expect(notice).toHaveText(`Now working in ${SECOND_ORG.name}. Showing Events.`);
    // the event screen was replaced by the other organisation's Events list
    expect(new URL(page.url()).hash).toBe('#/events');
    await expect(select).toHaveValue(SECOND_ORG.org_id);
    // The console re-mounted, so the new screen takes focus (the select blurs): the announcement must
    // survive that, or a screen reader never speaks it.
    await expect(page.locator('.app-shell-outlet h1').first()).toBeFocused();
    await page.waitForTimeout(600);
    await expect(notice).toHaveText(`Now working in ${SECOND_ORG.name}. Showing Events.`);
    // Heard, not shown: no panel opens under the header.
    await expect(page.locator('.app-shell-org-notice-open')).toHaveCount(0);
  });

  test('a refused switch (an unsynced change on this device) shows why under the header, keeps focus on the select, and a tap dismisses it', async ({
    page,
  }) => {
    await answerMyOrgs(page, [SECOND_ORG]);
    await signIn(page);
    await startInOrg(page, SEEDED_ORG);
    await page.goto('/app/#/events/7c2b6a2a-2f3a-4b6e-9b0a-2e6b4a1c9d01');
    await page.reload();
    const select = page.getByRole('combobox', { name: 'Organisation' });
    await expect(select).toHaveValue(SEEDED_ORG);
    await expect(page.locator('.app-shell-outlet h1').first()).toBeFocused();
    await page.evaluate(async () => {
      const outbox = await import('/src/core/outbox.js');
      await outbox.enqueueOperation('refusal_probe', {});
    });
    const headerBefore = await measureHeader(page);

    await select.focus();
    await select.selectOption(SECOND_ORG.org_id);
    const panel = page.locator('.app-shell-org-notice-open');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('not synced yet');
    await expect(select).toHaveValue(SEEDED_ORG);
    await expect(select).toBeFocused();
    // a refusal keeps the person on the event they were looking at
    expect(new URL(page.url()).hash).toContain('#/events/7c2b6a2a');
    // It overlays: the header is exactly as tall as before.
    expect((await measureHeader(page)).header).toBe(headerBefore.header);

    await page.locator('.app-shell-outlet h1').first().click();
    await expect(page.locator('.app-shell-org-notice-open')).toHaveCount(0);
  });

  test('the Team link is only there for the organisation the person owns, and the Team screen names the organisation it manages', async ({
    page,
  }) => {
    await answerMyOrgs(page, [SECOND_ORG]);
    await signIn(page);
    await page.goto('/app/#/events');
    const select = page.getByRole('combobox', { name: 'Organisation' });
    const notice = page.locator('#app-shell-org-notice');
    const heading = page.locator('.app-shell-outlet h1').first();
    const teamLink = page.getByRole('link', { name: 'Team', exact: true });

    // The made-up second organisation is first by name, so it starts active; the login owns only the
    // seeded one. Wait for the first screen to settle (a switch during the first load hides the focus move).
    await expect(select).toHaveValue(SECOND_ORG.org_id);
    await expect(heading).toBeFocused();
    await expect(teamLink).toHaveCount(0);

    // Owner here: the link appears, and the screen it opens names this organisation.
    await select.selectOption(SEEDED_ORG);
    await expect(notice).toHaveText('Now working in Local Dev Org. Showing Events.');
    await expect(teamLink).toBeVisible();
    await teamLink.click();
    await expect(heading).toHaveText('Team for Local Dev Org');
    await expect(page.locator('.team-screen .stage-meta').first()).toContainText(
      'logins that belong only to Local Dev Org',
    );

    // Switching away while the Team screen is on show replaces it, and the link goes with it.
    await select.selectOption(SECOND_ORG.org_id);
    await expect(notice).toHaveText(`Now working in ${SECOND_ORG.name}. Showing Events.`);
    expect(new URL(page.url()).hash).toBe('#/events');
    await expect(teamLink).toHaveCount(0);

    // Opened by hand, the other organisation's Team screen names it and refuses a non-owner.
    await navigateHash(page, '#/team');
    await expect(heading).toHaveText(`Team for ${SECOND_ORG.name}`);
    await expect(page.getByText('Only the owner can manage the team.')).toBeVisible();
    // A long name wraps rather than scrolling the page sideways.
    await page.setViewportSize({ width: 360, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    // And back: the first organisation's Team screen, named again.
    await page.setViewportSize({ width: 1440, height: 900 });
    await select.selectOption(SEEDED_ORG);
    await expect(notice).toHaveText('Now working in Local Dev Org. Showing Events.');
    await navigateHash(page, '#/team');
    await expect(heading).toHaveText('Team for Local Dev Org');
  });

  test('a long unbroken organisation name wraps in the Events headings instead of scrolling the page sideways', async ({
    page,
  }) => {
    const longName = 'A'.repeat(70);
    await answerMyOrgs(page, [
      {
        org_id: '10c8c375-afe6-41c7-a54e-ffaa15429688',
        name: longName,
        slug: 'long-name-co',
        role: 'organiser',
      },
    ]);
    await signIn(page);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/app/#/events');
    // First by name, so it starts active.
    await expect(page.locator('.events-org-eyebrow')).toHaveText(longName);
    await expect(
      page.getByRole('link', { name: `New event in ${longName}` }).first(),
    ).toBeAttached();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
