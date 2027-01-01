import { test, expect } from '@playwright/test';

// Seduh Sessions screens in a real browser, against the dev server with the database doors answered by the test
// (page.route on the Supabase RPC address), so no stack is needed. What a unit test cannot see:
//  A. a guest typing is not disturbed by a redraw (the same box stays: text, cursor and focus);
//  C/D. the projector fits 12 and 20 cups with long details on a real display, the join code clear of every cup,
//       and the stage fills the screen.

const CODE = 'ABCD2345';
// every number of cups from 1 to the paid limit, and the most a session can be set to
const COUNTS = [...Array.from({ length: 12 }, (_, i) => i + 1), 20];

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

// every detail at the longest the form allows (80 characters)
const L80 = (text) => text.padEnd(80, ' x').slice(0, 80);
const LONG = [
  {
    label: 'Maker or farm',
    value: L80('Finca Los Naranjos, a cooperative of small producers in the Huila region'),
  },
  {
    label: 'Origin',
    value: L80('Huila, Colombia, 1,850 metres above sea level, volcanic soil, shade grown'),
  },
  {
    label: 'Process',
    value: L80('Anaerobic natural, 72 hour fermentation in sealed steel tanks, then dried'),
  },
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

// What the database door actually received, by door name (the outcome, not what a box shows).
function watchRequests(page) {
  const seen = {};
  page.on('request', (req) => {
    if (req.method() !== 'POST' || !req.url().includes('/rest/v1/rpc/')) return;
    const name = new URL(req.url()).pathname.split('/').pop();
    (seen[name] ??= []).push(req.postDataJSON());
  });
  return seen;
}

test.describe('what a guest typed is what gets saved, whatever redraws in between', () => {
  test('join: nickname and email are sent in full', async ({ page }) => {
    let polls = 0;
    let name = 'Friday cupping night';
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const sent = watchRequests(page);
    await page.route(
      '**/rest/v1/rpc/**',
      rpcAnswers({
        // another guest joins on every poll
        tasting_projector_view: () => ({
          ...tastingView(3, { phase: 'lobby', current: -1, pace: 'guided', name }),
          guestCount: ++polls,
        }),
        tasting_join: () => ({ token: 'tok-1' }),
        tasting_guest_view: () => ({
          phase: 'lobby',
          nickname: 'Hana',
          samples: ['A', 'B', 'C'],
          current: -1,
          mine: {},
          info: {},
          descriptors: [],
          scale: 'reaction',
          askBuy: false,
          pace: 'guided',
        }),
      }),
    );
    await page.goto(`/sessions-live/#/join/${CODE}`);
    const nick = page.locator('[data-field="nick"]');
    await nick.click();
    await nick.pressSequentially('Han');
    await nick.evaluate((n) => (window.__nick = n));
    const seen = polls;
    await expect.poll(() => polls, { timeout: 15000 }).toBeGreaterThan(seen + 1);
    // a poll that only counts guests leaves the form alone: the very same box is still on the page
    expect(await nick.evaluate((n) => n === window.__nick)).toBe(true);
    await nick.pressSequentially('a');

    await page.getByLabel(/Share my email/).check();
    const mail = page.locator('[data-field="contact"]');
    await mail.click();
    await mail.pressSequentially('emy@exam');
    const seen2 = polls;
    await expect.poll(() => polls, { timeout: 15000 }).toBeGreaterThan(seen2 + 1);
    await mail.pressSequentially('ple');

    // something the guest's own screen shows really changes (the host renames the night): the screen is rebuilt
    name = 'Renamed night';
    await expect(page.locator('.phone-title')).toHaveText('Renamed night', { timeout: 15000 });
    await mail.pressSequentially('.com');
    await expect(page.locator('[data-field="nick"]')).toHaveValue('Hana');
    await expect(page.locator('[data-field="contact"]')).toHaveValue('emy@example.com');

    await page.getByRole('button', { name: 'Join the tasting' }).click();
    await expect.poll(() => sent.tasting_join?.length ?? 0).toBe(1);
    expect(sent.tasting_join[0]).toMatchObject({
      p_nickname: 'Hana',
      p_share: true,
      p_contact: 'emy@example.com',
    });
    expect(errors).toEqual([]);
  });

  test('tasting: own words are added and sent, even with a redraw while typing', async ({
    page,
  }) => {
    let polls = 0;
    let rev = 0;
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.addInitScript(
      (code) => localStorage.setItem(`seduh.sessions.guest.${code}`, 'tok-1'),
      CODE,
    );
    const sent = watchRequests(page);
    await page.route(
      '**/rest/v1/rpc/**',
      rpcAnswers({
        tasting_projector_view: () => ({
          ...tastingView(2, { info: {} }),
          guestCount: 5 + ++polls,
        }),
        tasting_guest_view: () => ({
          phase: 'tasting',
          nickname: 'Hana',
          samples: ['A', 'B'],
          current: 1,
          pace: 'open',
          mine: {},
          descriptors: ['floral', 'sweet'],
          scale: 'reaction',
          askBuy: false,
          info: { A: [{ label: 'Origin', value: `Huila rev ${rev}` }] },
        }),
        tasting_answer: () => 'ok',
      }),
    );
    await page.goto(`/sessions-live/#/join/${CODE}`);
    await page.getByRole('button', { name: 'Like' }).click();
    const own = page.locator('[data-field="own"]');
    await own.click();
    await own.pressSequentially('mango');
    await own.press('Enter');
    // the word is added and the box is empty again
    await expect(own).toHaveValue('');
    await expect(page.getByRole('button', { name: 'mango' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await own.pressSequentially('jas');
    const seen = polls;
    await expect.poll(() => polls, { timeout: 15000 }).toBeGreaterThan(seen + 1);
    rev = 1; // a real change to what this guest sees: the screen is rebuilt while a word is half typed
    await expect(page.getByText('Huila rev 1')).toBeVisible({ timeout: 15000 });
    await expect(own).toHaveValue('jas');
    await own.pressSequentially('mine');
    await own.press('Enter');
    await expect(own).toHaveValue('');
    await expect(page.getByRole('button', { name: 'jasmine' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    // a second word still works afterwards
    await own.pressSequentially('plum');
    await own.press('Enter');
    await page.getByRole('button', { name: /^Lock Cup A/ }).click();
    await expect.poll(() => sent.tasting_answer?.length ?? 0).toBe(1);
    expect(sent.tasting_answer[0]).toMatchObject({ p_label: 'A', p_score: 'like' });
    expect(sent.tasting_answer[0].p_tags).toEqual(['mango', 'jasmine', 'plum']);
    expect(errors).toEqual([]);
  });
});

for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
]) {
  for (const n of COUNTS) {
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

function revealView(n) {
  const samples = Array.from({ length: n }, (_, i) => String.fromCharCode(65 + i));
  return {
    ...tastingView(n, { phase: 'revealed', current: n - 1, askBuy: true }),
    results: samples.map((id, i) => ({
      id,
      // the longest a cup name can be (the form allows 80)
      revealName:
        `Ethiopia Yirgacheffe Konga Cooperative Washing Station, lot ${id}, heirloom washed`.slice(
          0,
          80,
        ),
      revealNote: i % 3 === 0 ? 'Fruity and clean, a crowd favourite' : '',
      info: [
        { label: 'Name', value: `Lot ${id}` },
        { label: 'Maker or farm', value: LONG[0].value },
        { label: 'Origin', value: LONG[1].value },
      ],
      n: 12,
      like: 12 - (i % 9),
      neutral: i % 5,
      dislike: i % 4,
      buyYes: 5,
      buyMaybe: 3,
      buyNo: 2,
    })),
  };
}

for (const [width, height] of [
  [1280, 720],
  [1920, 1080],
]) {
  for (const n of COUNTS) {
    test(`projector reveal: all ${n} cups ranked and visible at ${width}x${height}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: { width, height } });
      const page = await context.newPage();
      await page.route(
        '**/rest/v1/rpc/**',
        rpcAnswers({ tasting_projector_view: () => revealView(n) }),
      );
      await page.goto(`/sessions-live/#/screen/${CODE}`);
      await expect(page.locator('.rank')).toHaveCount(n);
      const m = await page.evaluate(() => {
        const main = document.querySelector('.stage-main');
        const stage = document.querySelector('.stage').getBoundingClientRect();
        return {
          overflow: main.scrollHeight - main.clientHeight,
          pageOverflow: document.documentElement.scrollHeight - window.innerHeight,
          places: [...document.querySelectorAll('.rank-n')].map((e) => e.textContent),
          rows: [...document.querySelectorAll('.rank')].map((e) => {
            const r = e.getBoundingClientRect();
            const name = e.querySelector('.rank-name');
            const buy = e.querySelector('.rank-buy');
            const br = buy?.getBoundingClientRect();
            return {
              b: r.bottom,
              r: r.right,
              stageB: stage.bottom,
              stageR: stage.right,
              nameLines: Math.round(
                name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight),
              ),
              buyText: buy?.textContent ?? null,
              buyB: br?.bottom ?? 0,
              buyR: br?.right ?? 0,
            };
          }),
        };
      });
      expect(m.overflow).toBeLessThanOrEqual(1);
      expect(m.pageOverflow).toBeLessThanOrEqual(0);
      for (const r of m.rows) {
        expect(r.b).toBeLessThanOrEqual(r.stageB);
        expect(r.r).toBeLessThanOrEqual(r.stageR);
        // a long name is cut on one line; it never wraps and pushes the row down
        expect(r.nameLines).toBe(1);
        // the buying interest is on screen for every cup, never cut off
        expect(r.buyText).toBe('5 of 10 would buy a bag');
        expect(r.buyB).toBeLessThanOrEqual(r.stageB);
        expect(r.buyR).toBeLessThanOrEqual(r.stageR);
      }
      // equal numbers on the screen share a place (1, 1, 3 ...), worked out here from the counts the page was given
      const data = revealView(n).results.map((x) => Math.round((x.like / x.n) * 100));
      const wanted = data
        .map((pct, i) => ({ pct, i }))
        .sort((a, b) => b.pct - a.pct || a.i - b.i)
        .map((x) => String(1 + data.filter((o) => o > x.pct).length));
      expect(m.places).toEqual(wanted);
      await context.close();
    });
  }
}
