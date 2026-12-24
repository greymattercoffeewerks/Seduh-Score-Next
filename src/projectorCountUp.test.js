// @vitest-environment jsdom
// The count-up on the REAL screens: each format's own projector code builds the standings cells, so a count-up that
// only works on a bare number passes a sample cell and never runs in a room. These tests mount each format's real
// screen, move to its standings page, republish with changed numbers, and read what the screen's cells do.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { selectBtcScreen } from './formats/btc/projectorScreens.js';
import { createBtcProjectorBody } from './formats/btc/projectorBody.js';
import { createProjectorBody as createCupTasterProjectorBody } from './formats/cup-taster/projectorBody.js';
import { createLigaProjectorBody } from './formats/liga-seduh/projectorBody.js';
import { mountViewerShell } from './core/viewer-shell.js';
import { selectProjectorScreen } from './formats/cup-taster/projectorScreens.js';
import { selectLigaScreen } from './formats/liga-seduh/projectorScreens.js';
import { COUNT_CLASS, COUNT_OVERLAY_CLASS } from './core/countUp.js';
import { TICK_CLASS } from './core/rankMotion.js';

const DWELL = 10_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (fn) => setTimeout(() => fn(performance.now()), 16));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

// Mount the screen, step to the page that shows the standings, republish with `next`, and return the first row's
// cells as the screen drew them: the real text, whether it counts or ticks, and the overlay text on show.
function republish(screen, first, next) {
  const host = document.createElement('div');
  document.body.append(host);
  const handle = screen.mount(host, first);
  let steps = 0;
  while (!host.querySelector('.stage-standing-row') && steps < 8) {
    vi.advanceTimersByTime(DWELL);
    steps += 1;
  }
  expect(host.querySelector('.stage-standing-row')).not.toBeNull();
  handle.update(next);
  const cells = [
    ...host.querySelector('.stage-standing-row').querySelectorAll('.stage-standing-cell'),
  ].map((cell) => ({
    real: cell.textContent.replace(
      cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)?.textContent ?? '',
      '',
    ),
    counting: cell.classList.contains(COUNT_CLASS),
    ticking: cell.classList.contains(TICK_CLASS),
    overlay: cell.querySelector(`.${COUNT_OVERLAY_CLASS}`)?.textContent ?? null,
  }));
  handle.destroy();
  return cells;
}

describe('count-up on the real projector screens', () => {
  it('BTC: "7 wins" and "259 pts" count their number and keep their words', () => {
    const table = (wins, points) => ({
      phase: 'preliminary',
      standings: [
        { position: 1, teamName: 'Bean Scene', country: null, played: 8, wins, points },
        { position: 2, teamName: 'Grind House', country: null, played: 8, wins: 1, points: 40 },
      ],
    });
    const first = table(6, 240);
    const cells = republish(selectBtcScreen(first), first, table(7, 259));
    expect(cells).toEqual([
      { real: '7 wins', counting: true, ticking: false, overlay: '6 wins' },
      { real: '259 pts', counting: true, ticking: false, overlay: '240 pts' },
    ]);
  });

  it('Cup Taster: "6/8" counts the 6, and the time ticks instead', () => {
    const stage = { kind: 'prelims', ordinal: 1, setCount: 8 };
    const table = (numCorrect, secs) => ({
      stage,
      standings: [
        {
          position: 1,
          displayName: 'Cupper 1',
          numCorrect,
          totalElapsedSecs: secs,
          tieStatus: null,
        },
        {
          position: 2,
          displayName: 'Cupper 2',
          numCorrect: 2,
          totalElapsedSecs: 300,
          tieStatus: null,
        },
      ],
    });
    const first = table(5, 245);
    const cells = republish(selectProjectorScreen(first), first, table(6, 230));
    expect(cells[0]).toEqual({ real: '6/8', counting: true, ticking: false, overlay: '5/8' });
    expect(cells[1].counting).toBe(false);
    expect(cells[1].ticking).toBe(true);
  });

  it('Liga: "6 pts" and "3 played" count their number and keep their words', () => {
    const table = (points, played) => ({
      eventName: 'Liga Test',
      phase: 'live',
      brewers: 2,
      rounds: { current: 2, total: 2 },
      table: [
        { position: 1, name: 'Alya', points, wins: 0, played, withdrawn: false, level: false },
        { position: 2, name: 'Bima', points: 1, wins: 0, played, withdrawn: false, level: false },
      ],
      cut: null,
      nowPlaying: [],
      recent: [],
      final: null,
      champion: null,
    });
    const first = table(4, 2);
    const cells = republish(selectLigaScreen(first), first, table(6, 3));
    expect(cells).toEqual([
      { real: '6 pts', counting: true, ticking: false, overlay: '4 pts' },
      { real: '3 played', counting: true, ticking: false, overlay: '2 played' },
    ]);
  });
});

// ---------- the whole room: the viewer shell around a real projector body ----------
// The shell (core/viewer-shell.js) plays rank motion around the WHOLE body on every payload, and the page loop
// (core/stagePageLoop.js) plays it again around each page: two layers on one redraw. And a confirmed result plays
// its moments before the table is shown again. These tests run both for real and read what is VISIBLE (the overlay
// where there is one, the cell's own text where there is not) part-way through the count, not only at the end.

function fakeClient(row) {
  const db = { row };
  let onChange = null;
  const builder = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    limit: () => builder,
    maybeSingle: () => Promise.resolve({ data: structuredClone(db.row), error: null }),
  };
  const channel = {
    on(_e, _f, handler) {
      onChange = handler;
      return channel;
    },
    subscribe(cb) {
      Promise.resolve().then(() => cb('SUBSCRIBED'));
      return channel;
    },
  };
  return {
    from: () => builder,
    rpc: () =>
      Promise.resolve({
        data: [{ id: 'ev1', name: 'Test event', event_date: null, is_test: false }],
        error: null,
      }),
    channel: () => channel,
    removeChannel: () => {},
    publish(payload) {
      db.row = { ...db.row, payload };
      onChange?.({});
    },
  };
}

const standingsPayload = (rows, extra = {}) => ({
  phase: 'preliminary',
  standings: rows.map(([teamName, wins, points], i) => ({
    position: i + 1,
    teamName,
    country: null,
    played: 4,
    wins,
    points,
  })),
  recentResults: [],
  ...extra,
});

const cupTasterPayload = (numCorrect, secs) => ({
  stage: { kind: 'prelims', ordinal: 1, setCount: 8 },
  standings: [
    { position: 1, displayName: 'Cupper 1', numCorrect, totalElapsedSecs: secs, tieStatus: null },
    { position: 2, displayName: 'Cupper 2', numCorrect: 2, totalElapsedSecs: 300, tieStatus: null },
  ],
});

const ligaPayload = (points, played) => ({
  eventName: 'Liga Test',
  phase: 'live',
  brewers: 2,
  rounds: { current: 2, total: 2 },
  table: [
    { position: 1, name: 'Alya', points, wins: 0, played, withdrawn: false, level: false },
    { position: 2, name: 'Bima', points: 1, wins: 0, played, withdrawn: false, level: false },
  ],
  cut: null,
  nowPlaying: [],
  recent: [],
  final: null,
  champion: null,
});

async function mountRoom(createBody, format, first) {
  const client = fakeClient({
    id: 's1',
    org_id: 'org1',
    event_id: 'ev1',
    format,
    active: true,
    is_test: false,
    payload: first,
  });
  const body = createBody();
  const root = document.createElement('div');
  document.body.append(root);
  await mountViewerShell(root, {
    orgId: 'org1',
    renderBody: body.renderBody,
    hasContent: body.hasContent,
    showChrome: false,
    client,
  });
  await vi.advanceTimersByTimeAsync(50);
  return { root, client };
}

// What a person sees in a cell now: the overlay if a count is on show, else the cell's own text. `overlays` is how
// many there are (never more than one).
function visible(cell) {
  const overlays = cell.querySelectorAll(`.${COUNT_OVERLAY_CLASS}`);
  const own = [...cell.childNodes]
    .filter((n) => !(n.nodeType === 1 && n.classList.contains(COUNT_OVERLAY_CLASS)))
    .map((n) => n.textContent)
    .join('');
  return { shown: overlays[0]?.textContent ?? own, own, overlays: overlays.length };
}

const firstRowCells = (root) => [
  ...root.querySelector('.stage-standing-row').querySelectorAll('.stage-standing-cell'),
];

// One case per projector: the cells of its first row as its real code writes them, before and after one result.
const ROOMS = [
  {
    name: 'BTC',
    create: createBtcProjectorBody,
    format: 'btc',
    before: standingsPayload([
      ['Bean Scene', 4, 240],
      ['Grind House', 1, 40],
    ]),
    after: standingsPayload([
      ['Bean Scene', 5, 259],
      ['Grind House', 1, 40],
    ]),
    final: ['5 wins', '259 pts'],
    shape: [/^\d+ wins?$/, /^\d+ pts$/],
  },
  {
    name: 'Cup Taster',
    create: createCupTasterProjectorBody,
    format: 'cup_taster',
    before: cupTasterPayload(5, 245),
    after: cupTasterPayload(6, 230),
    // the time is not counted: it ticks, so only the first cell is a count
    final: ['6/8', null],
    shape: [/^\d\/8$/, null],
  },
  {
    name: 'Liga',
    create: createLigaProjectorBody,
    format: 'liga_seduh',
    before: ligaPayload(4, 2),
    after: ligaPayload(6, 3),
    final: ['6 pts', '3 played'],
    shape: [/^\d+ pts?$/, /^\d+ played$/],
  },
];

describe.each(ROOMS)(
  'count-up through the real viewer shell and the real $name projector body',
  (room) => {
    it('never shows a doubled number while the shell and the page loop both redraw', async () => {
      const { root, client } = await mountRoom(room.create, room.format, room.before);
      expect(root.querySelector('.stage-standing-row')).not.toBeNull();
      client.publish(room.after);
      const frames = [];
      for (let i = 0; i < 9; i += 1) {
        await vi.advanceTimersByTimeAsync(i === 0 ? 1 : 60);
        frames.push(firstRowCells(root).map(visible));
      }
      for (const frame of frames) {
        frame.forEach((cell, i) => {
          expect(cell.overlays).toBeLessThanOrEqual(1);
          if (room.shape[i]) expect(cell.shown).toMatch(room.shape[i]);
          if (room.final[i]) expect(cell.own).toBe(room.final[i]); // the real value, from the first frame
          // the overlay is never the real text with another number glued on
          expect(cell.shown.length).toBeLessThanOrEqual(cell.own.length + 2);
        });
      }
      // it really counted (something other than the final text was on show), and it ended on the final text
      expect(frames.flat().some((cell) => cell.shown !== cell.own)).toBe(true);
      for (const cell of firstRowCells(root).map(visible)) expect(cell.shown).toBe(cell.own);
      expect(root.querySelectorAll(`.${COUNT_OVERLAY_CLASS}`)).toHaveLength(0);
    });
  },
);

describe('count-up when the table comes back after a result (BTC)', () => {
  it('counts when the table comes back after a result and the rank moment, from the numbers the room last saw', async () => {
    const before = standingsPayload([
      ['Bean Scene', 6, 240],
      ['Grind House', 1, 40],
    ]);
    const result = {
      matchId: 'm9',
      round: 'preliminary',
      roundLabel: 'Preliminary',
      confirmedAt: '2026-12-24T10:00:00.000Z',
      level: false,
      tiebreak: null,
      teams: [
        {
          name: 'Bean Scene',
          tokens: 30,
          total: 19,
          bonuses: { win: true, fastest: false, signature: false },
          winner: true,
        },
        {
          name: 'Grind House',
          tokens: 15,
          total: 5,
          bonuses: { win: false, fastest: false, signature: false },
          winner: false,
        },
      ],
    };
    const after = standingsPayload(
      [
        ['Bean Scene', 7, 259],
        ['Grind House', 1, 40],
      ],
      { recentResults: [result] },
    );
    const { root, client } = await mountRoom(createBtcProjectorBody, 'btc', before);
    client.publish(after);
    await vi.advanceTimersByTimeAsync(1);
    // the moments play first: the table is not on screen
    expect(root.querySelector('.stage-standing-row')).toBeNull();
    // ...then the display returns to the table, freshly mounted with the new numbers
    let seen = null;
    for (let t = 0; t < 40_000 && !seen; t += 100) {
      await vi.advanceTimersByTimeAsync(100);
      if (root.querySelector('.stage-standing-row')) seen = firstRowCells(root).map(visible);
    }
    expect(seen).not.toBeNull();
    expect(seen.map((c) => c.own)).toEqual(['7 wins', '259 pts']);
    expect(seen.map((c) => c.shown)).toEqual(['6 wins', '240 pts']); // counting up from what was last seen
    await vi.advanceTimersByTimeAsync(700);
    expect(firstRowCells(root).map((c) => visible(c).shown)).toEqual(['7 wins', '259 pts']);
  });
});
