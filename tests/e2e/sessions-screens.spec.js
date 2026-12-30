import { test, expect } from '@playwright/test';

// Seduh Sessions screens in a real browser, against the dev server with the database doors answered by the test
// (page.route on the Supabase RPC address), so no stack is needed. What a unit test cannot see:
//  A. a guest typing is not disturbed by a redraw (the same box stays: text, cursor and focus);
//  C/D. the projector fits 12 and 20 cups with long details on a real display, the join code clear of every cup,
//       and the stage fills the screen.

const CODE = 'ABCD2345';

function rpcAnswers(handlers) {
  return async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    const body = handlers[name]?.();
    await route.fulfill({
      status: body === undefined ? 404 : 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify(body ?? { message: 'not mocked' }),
    });
  };
}

const LONG = [
  { label: 'Maker or farm', value: 'Finca Los Naranjos, a cooperative of small producers' },
  { label: 'Origin', value: 'Huila, Colombia, 1,850 metres' },
  { label: 'Process', value: 'Anaerobic natural, 72 hour fermentation' },
];

function tastingView(n, extra = {}) {
  const samples = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
  return {
    name: 'Friday cupping night',
    phase: 'tasting',
    scale: 'reaction',
    askBuy: false,
    pace: 'open',
    mode: 'open',
    current: n - 1,
    guestCount: 14,
    guestLimit: 60,
    nicknames: [],
    samples,
    locked: Object.fromEntries(samples.map((s) => [s, 9])),
    info: Object.fromEntries(samples.map((s) => [s, LONG])),
    results: null,
    ...extra,
  };
}

test.describe('A guest typing is not interrupted by a redraw', () => {
  test('nickname and email keep their text and cursor across redraws', async ({ page }) => {
    let polls = 0;
    await page.route(
      '**/rest/v1/rpc/**',
      rpcAnswers({
        // another guest joins on every poll, so the join screen redraws each time
        tasting_projector_view: () => ({
          ...tastingView(3, { phase: 'lobby', current: -1, pace: 'guided' }),
          guestCount: ++polls,
        }),
      }),
    );
    await page.goto(`/sessions-live/#/join/${CODE}`);
    const nick = page.locator('[data-field="nick"]');
    await nick.click();
    await nick.pressSequentially('Han');
    const seen = polls;
    await expect.poll(() => polls, { timeout: 15000 }).toBeGreaterThan(seen + 1);
    await nick.pressSequentially('a');
    await expect(nick).toHaveValue('Hana');
    await expect(nick).toBeFocused();

    await page.getByLabel(/Share my email/).check();
    const mail = page.locator('[data-field="contact"]');
    await mail.click();
    await mail.pressSequentially('hana@exam');
    const seen2 = polls;
    await expect.poll(() => polls, { timeout: 15000 }).toBeGreaterThan(seen2 + 1);
    await mail.pressSequentially('ple.com');
    await expect(mail).toHaveValue('hana@example.com');
    await expect(mail).toBeFocused();
  });
});

for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
]) {
  for (const n of [12, 20]) {
    test(`projector: ${n} cups with long details fit at ${width}x${height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      await page.route(
        '**/rest/v1/rpc/**',
        rpcAnswers({ tasting_projector_view: () => tastingView(n) }),
      );
      await page.goto(`/sessions-live/#/screen/${CODE}`);
      await expect(page.locator('.cupcard')).toHaveCount(n);

      const m = await page.evaluate(() => {
        const box = (e) => {
          const r = e.getBoundingClientRect();
          return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width };
        };
        const main = document.querySelector('.stage-main');
        return {
          stage: box(document.querySelector('.stage')),
          cards: [...document.querySelectorAll('.cupcard')].map(box),
          qr: box(document.querySelector('.qr-corner')),
          qrSvg: box(document.querySelector('.qr-corner svg')),
          mainOverflow: main.scrollHeight - main.clientHeight,
          pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
          pageOverflowX: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      // D: the stage is the screen
      expect(m.stage.w).toBeGreaterThanOrEqual(width - 1);
      expect(m.stage.b - m.stage.t).toBeGreaterThanOrEqual(height - 1);
      expect(m.pageOverflow).toBeLessThanOrEqual(0);
      expect(m.pageOverflowX).toBeLessThanOrEqual(0);
      // C: nothing runs off the stage, and the join code covers no cup
      expect(m.mainOverflow).toBeLessThanOrEqual(1);
      for (const c of m.cards) {
        expect(c.b).toBeLessThanOrEqual(m.stage.b);
        expect(c.r).toBeLessThanOrEqual(m.stage.r);
        const apart = c.r <= m.qr.l || c.l >= m.qr.r || c.b <= m.qr.t || c.t >= m.qr.b;
        expect(apart).toBe(true);
      }
      // the join code can be read from the back of a room: at least a tenth of the screen's width
      expect(m.qrSvg.w).toBeGreaterThanOrEqual(width * 0.1);
      await context.close();
    });
  }
}
