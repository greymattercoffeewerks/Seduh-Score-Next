// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { _clearAllForTests } from '../../core/db.js';
import { _resetOutboxOwnerForTests } from '../../core/outbox.js';
import { endActiveTour } from '../../core/tour.js';
import { mountLigaEventScreen } from './eventScreen.js';
import { dataHandlers } from './data.js';
import { LIGA_LIVE_OPERATION } from './liveSession.js';
import { playTourSteps } from './tours.js';

const EVENT = { id: 'ev', org_id: 'org', format: 'liga_seduh', name: 'Liga night', is_test: true };

async function waitUntil(check, ms = 4000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

// A tiny read-only client that also records the doors called.
function clientWith(tables, event = EVENT) {
  const calls = [];
  const client = {
    calls,
    from(name) {
      const rows = tables[name] ?? [];
      const q = {
        select: () => q,
        eq: () => q,
        order: () => q,
        range: () => q,
        single: async () => ({ data: name === 'events' ? event : rows[0], error: null }),
        maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
        then: (resolve) => resolve({ data: rows, error: null }),
      };
      return q;
    },
    rpc: async (name, args) => {
      calls.push([name, args]);
      return { error: null, status: 200 };
    },
  };
  return client;
}

const names = ['Ana', 'Bima', 'Citra', 'Dewi'];
const entries = names.map((n) => ({ id: `e${n}`, display_name: n, withdrawn: false }));
const brewers = names.map((n) => ({
  id: `b${n}`,
  entry_id: `e${n}`,
  joined_from_round: 1,
  withdrawn_after_round: null,
}));
// Round 1: Ana, Bima and Citra play a triad (Bima 2, Ana 1, confirmed); Dewi rests.
const playing = (confirmed = true) => ({
  event_entries: entries,
  liga_brewers: brewers,
  liga_matches: [
    {
      id: 'm1',
      round: 1,
      position: 1,
      type: 'triad',
      is_final: false,
      judge_vote_entry_id: null,
      confirmed_at: confirmed ? '2026-12-22T10:00:00Z' : null,
    },
    {
      id: 'm2',
      round: 1,
      position: 2,
      type: 'rest',
      is_final: false,
      judge_vote_entry_id: null,
      confirmed_at: null,
    },
  ],
  liga_seats: [
    { match_id: 'm1', entry_id: 'eAna', position: 1 },
    { match_id: 'm1', entry_id: 'eBima', position: 2 },
    { match_id: 'm1', entry_id: 'eCitra', position: 3 },
    { match_id: 'm2', entry_id: 'eDewi', position: 1 },
  ],
  liga_vote_counts: [
    { match_id: 'm1', stage: 'first', cup_entry_id: 'eBima', votes: 2 },
    { match_id: 'm1', stage: 'first', cup_entry_id: 'eAna', votes: 1 },
  ],
});

async function mount(tables, event = EVENT) {
  const root = document.createElement('div');
  document.body.append(root);
  const client = clientWith({ events: [event], ...tables }, event);
  await mountLigaEventScreen(root, { eventId: 'ev', client, handlers: dataHandlers(client) });
  return { root, client };
}

// A client whose liga_set_votes door really changes the votes, and whose NEXT read of the vote counts (armed after the
// screen has mounted) takes its picture of the table at once but answers only when the test lets it: a reload that was
// already under way while the organiser kept tapping.
async function mountWithGatedVoteRead(tables) {
  const root = document.createElement('div');
  document.body.append(root);
  const client = clientWith({ events: [EVENT], ...tables }, EVENT);
  const gate = { armed: false, open: null };
  const baseFrom = client.from.bind(client);
  client.from = (name) => {
    const q = baseFrom(name);
    if (name !== 'liga_vote_counts') return q;
    q.then = (resolve) => {
      const picture = tables.liga_vote_counts.map((r) => ({ ...r }));
      if (!gate.armed) return resolve({ data: picture, error: null });
      gate.armed = false;
      gate.open = () => resolve({ data: picture, error: null });
      return undefined;
    };
    return q;
  };
  const baseRpc = client.rpc;
  client.rpc = async (name, args) => {
    if (name === 'liga_set_votes') {
      const rows = tables.liga_vote_counts;
      const at = rows.findIndex(
        (r) =>
          r.match_id === args.p_match_id &&
          r.stage === args.p_stage &&
          r.cup_entry_id === args.p_cup_entry_id,
      );
      if (at >= 0) rows.splice(at, 1);
      if (args.p_votes > 0) {
        rows.push({
          match_id: args.p_match_id,
          stage: args.p_stage,
          cup_entry_id: args.p_cup_entry_id,
          votes: args.p_votes,
        });
      }
    }
    return baseRpc(name, args);
  };
  await mountLigaEventScreen(root, { eventId: 'ev', client, handlers: dataHandlers(client) });
  gate.armed = true;
  return {
    root,
    client,
    release: {
      held: () => gate.open !== null,
      open: () => {
        const go = gate.open;
        gate.open = null;
        go?.();
      },
    },
  };
}

beforeEach(async () => {
  endActiveTour?.();
  await _clearAllForTests();
  _resetOutboxOwnerForTests();
  document.body.innerHTML = '';
});

describe('the Liga Seduh organiser screen: setup', () => {
  it('says TEST on a test event, lists the brewers and shows the plan and the demo loader', async () => {
    const { root } = await mount({ event_entries: entries });
    expect(root.querySelector('.is-test-banner').textContent).toContain('Test Data');
    expect(root.querySelector('.liga-roster').textContent).toContain('Citra');
    expect(root.textContent).toContain('3 rounds, 2 matches each');
    expect(root.textContent).toContain('Load demo');
  });
  it('a real event has no TEST banner and no demo loader', async () => {
    const { root } = await mount({ event_entries: entries }, { ...EVENT, is_test: false });
    expect(root.querySelector('.is-test-banner')).toBeNull();
    expect(root.textContent).not.toContain('Load demo');
  });
  it('cannot start the draw with fewer than 2 brewers', async () => {
    const { root } = await mount({ event_entries: [entries[0]] });
    const start = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Start the draw',
    );
    expect(start.getAttribute('aria-disabled')).toBe('true');
    expect(root.textContent).toContain('Add at least 2 brewers');
  });
  it('starting saves the rounds then sends the whole draw with a seed', async () => {
    const { root, client } = await mount({ event_entries: entries });
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Start the draw').click();
    await waitUntil(() => client.calls.some(([n]) => n === 'liga_start_event'));
    const start = client.calls.find(([n]) => n === 'liga_start_event')[1];
    expect(client.calls[0][0]).toBe('liga_save_settings');
    expect(start.p_seed).toBeTruthy();
    expect(start.p_draw[0].round).toBe(1);
    const ids = start.p_draw[0].groups.flatMap((g) => g.entry_ids).sort();
    expect(ids).toEqual(['eAna', 'eBima', 'eCitra', 'eDewi']);
  });
});

describe('the Liga Seduh organiser screen: the live display', () => {
  it('a write queues a live publish even when "is it live" could not be checked', async () => {
    const root = document.createElement('div');
    document.body.append(root);
    const client = clientWith({ events: [EVENT], event_entries: entries }, EVENT);
    const published = [];
    const handlers = {
      ...dataHandlers(client),
      [LIGA_LIVE_OPERATION]: async (payload) => {
        published.push(payload);
      },
    };
    await mountLigaEventScreen(root, { eventId: 'ev', client, handlers });
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Start the draw').click();
    await waitUntil(() => published.length > 0);
    expect(published[0]).toMatchObject({ eventId: 'ev', format: 'liga_seduh', onlyIfLive: true });
  });
});

describe('the Liga Seduh organiser screen: play', () => {
  it('shows the round, the table and a rest, with the match counted per cup', async () => {
    const { root } = await mount(playing());
    expect(root.textContent).toContain('Round 1');
    expect(root.querySelector('[data-match="m1"]').dataset.stage).toBe('confirmed');
    expect(root.querySelector('[data-match="m2"]').textContent).toContain('Dewi rests this round');
    const table = root.querySelector('.liga-table');
    expect(table.textContent).toContain('Bima');
    expect(table.querySelector('tbody tr').textContent).toContain('Bima');
  });
  it('after a vote tap the redraw puts focus back on the tile WITHOUT scrolling the page', async () => {
    const { root } = await mount(playing(false));
    const tile = () => root.querySelector('[data-match="m1"] .liga-less[aria-label*="Ana"]');
    tile().focus();
    const seen = [];
    const real = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      if (this.dataset?.focusKey?.includes('-less-')) seen.push(options);
      return real.call(this, options);
    };
    try {
      tile().click(); // the screen redraws at once (the vote is laid over the table), then again once the save settles
      await waitUntil(() => seen.length >= 1);
    } finally {
      HTMLElement.prototype.focus = real;
    }
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((o) => o && o.preventScroll === true)).toBe(true);
  });
  it('a tap on a cup sets that cup’s count (absolute) through the outbox', async () => {
    const { root, client } = await mount(playing(false));
    root.querySelector('[data-match="m1"] [data-cup="eCitra"]').click();
    // Bima 2 + Ana 1 already makes 3 of 3: the tap is refused on the screen, nothing is sent
    expect(client.calls.some(([n]) => n === 'liga_set_votes')).toBe(false);
    root.querySelector('[data-match="m1"] .liga-less[aria-label*="Ana"]').click();
    await waitUntil(() => client.calls.some(([n]) => n === 'liga_set_votes'));
    expect(client.calls.find(([n]) => n === 'liga_set_votes')[1]).toMatchObject({
      p_match_id: 'm1',
      p_stage: 'first',
      p_cup_entry_id: 'eAna',
      p_votes: 0,
    });
  });
  describe('what they brought', () => {
    const withNotes = (confirmed = true) => {
      const t = playing(confirmed);
      t.liga_seats = t.liga_seats.map((r) =>
        r.entry_id === 'eBima'
          ? { ...r, device: 'UFO', filter_name: 'Abaca' }
          : r.entry_id === 'eAna'
            ? { ...r, device: 'ufo' }
            : r,
      );
      return t;
    };
    it('typing a note sends it through liga_set_brought with both boxes of that brewer', async () => {
      const { root, client } = await mount(withNotes(false));
      const box = root.querySelector('[data-match="m1"] [aria-label="Citra: brewer"]');
      box.value = 'Moka pot';
      box.dispatchEvent(new Event('change', { bubbles: true }));
      await waitUntil(() => client.calls.some(([n]) => n === 'liga_set_brought'));
      expect(client.calls.find(([n]) => n === 'liga_set_brought')[1]).toMatchObject({
        p_match_id: 'm1',
        p_entry_id: 'eCitra',
        p_brewer: 'Moka pot',
        p_filter: null,
      });
    });
    it('shows the notes already saved, and a card that sums them up once a match is confirmed', async () => {
      const { root } = await mount(withNotes(true));
      expect(root.querySelector('[aria-label="Bima: filter"]').value).toBe('Abaca');
      const card = root.querySelector('[data-tour="liga-brought"]');
      expect(card).not.toBeNull();
      // "UFO" and "ufo" are one brewer type
      expect(card.textContent).toContain('Noted for 2 of 3 seats');
      expect(card.querySelectorAll('tbody tr').length).toBe(2); // one brewer row (UFO), one filter row (Abaca)
    });
    it('shows no summary card while nothing is noted', async () => {
      const { root } = await mount(playing(true));
      expect(root.querySelector('[data-tour="liga-brought"]')).toBeNull();
    });
    it('an open note box stays open, and typed text survives, across a redraw', async () => {
      const { root, client } = await mount(withNotes(false));
      const details = root.querySelector('[data-match="m1"] .liga-brought');
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      const box = root.querySelector('[data-match="m1"] [aria-label="Citra: filter"]');
      box.value = 'Cl';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      // a tap on a vote count redraws the screen
      root.querySelector('[data-match="m1"] .liga-less[aria-label*="Ana"]').click();
      await waitUntil(() => client.calls.some(([n]) => n === 'liga_set_votes'));
      const after = root.querySelector('[data-match="m1"] .liga-brought');
      expect(after.open).toBe(true);
      expect(root.querySelector('[data-match="m1"] [aria-label="Citra: filter"]').value).toBe('Cl');
    });
  });
  describe('a refused save', () => {
    // Stands in for a phone screen: the feedback line is `top` pixels from the top of an 800px-high window, and every
    // scrollIntoView call is recorded with the element it was called on.
    function pretendFeedbackIsAt(top) {
      const scrolled = [];
      const realRect = Element.prototype.getBoundingClientRect;
      const realScroll = Element.prototype.scrollIntoView;
      Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
      Element.prototype.getBoundingClientRect = function () {
        if (this.classList?.contains('screen-feedback')) {
          return { top, bottom: top + 40, left: 0, right: 300, width: 300, height: 40 };
        }
        return realRect.call(this);
      };
      Element.prototype.scrollIntoView = function (options) {
        scrolled.push({ el: this, options });
      };
      return {
        scrolled,
        restore() {
          Element.prototype.getBoundingClientRect = realRect;
          Element.prototype.scrollIntoView = realScroll;
        },
      };
    }
    async function refuseConfirmWhileScrolledAway(top) {
      const { root, client } = await mount(playing(false));
      const baseRpc = client.rpc;
      client.rpc = async (name, args) => {
        if (name === 'liga_confirm_match') {
          client.calls.push([name, args]);
          return {
            error: { code: 'P0001', message: 'changed', hint: 'liga_result_changed' },
            status: 400,
          };
        }
        return baseRpc(name, args);
      };
      const view = pretendFeedbackIsAt(top);
      try {
        [...root.querySelectorAll('[data-match="m1"] button')]
          .find((b) => b.textContent === 'Confirm result')
          .click();
        await waitUntil(() => root.querySelector('.screen-feedback')?.dataset.tone === 'error');
        await new Promise((r) => setTimeout(r, 50));
      } finally {
        view.restore();
      }
      return { root, scrolled: view.scrolled };
    }
    it('brings its message into view when the organiser has scrolled past it', async () => {
      const { root, scrolled } = await refuseConfirmWhileScrolledAway(-400);
      expect(root.querySelector('.screen-feedback').textContent).not.toBe('');
      expect(scrolled).toHaveLength(1);
      expect(scrolled[0].el).toBe(root.querySelector('.screen-feedback'));
      expect(scrolled[0].options).toMatchObject({ block: 'center' });
    });
    it('leaves the page alone when the message is already on screen', async () => {
      const { scrolled } = await refuseConfirmWhileScrolledAway(100);
      expect(scrolled).toHaveLength(0);
    });
  });
  it('Confirm sends the placings the organiser saw', async () => {
    const { root, client } = await mount(playing(false));
    [...root.querySelectorAll('[data-match="m1"] button')]
      .find((b) => b.textContent === 'Confirm result')
      .click();
    await waitUntil(() => client.calls.some(([n]) => n === 'liga_confirm_match'));
    expect(client.calls.find(([n]) => n === 'liga_confirm_match')[1].p_expected_placements).toEqual(
      ['eBima', 'eAna', 'eCitra'],
    );
  });
  it('the Final waits until every match is confirmed', async () => {
    const open = await mount(playing(false));
    expect(open.root.textContent).not.toContain('The Final');
    document.body.innerHTML = '';
    const done = await mount(playing(true));
    expect(done.root.textContent).toContain('The Final');
    expect(done.root.textContent).toContain('Start the Final');
  });
  describe('naming the two external judges on a real (not demo) Liga', () => {
    // three brewers, all played: no tie at the cut, so the only thing left to fill in is the two names
    const noTie = () => ({ ...playing(true), liga_brewers: brewers.slice(0, 3) });
    const startButton = (root) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent === 'Start the Final');
    const type = (input, text) => {
      input.focus();
      input.value = text;
      input.setSelectionRange?.(text.length, text.length);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    it('starts unavailable, and is not marked busy while it only waits for the names', async () => {
      const { root } = await mount(noTie());
      const start = startButton(root);
      expect(start.getAttribute('aria-disabled')).toBe('true');
      expect(start.hasAttribute('aria-busy')).toBe(false);
    });
    it('becomes available as soon as both names are typed, without a redraw or losing the cursor', async () => {
      const { root, client } = await mount(noTie());
      const start = startButton(root);
      const j1 = root.querySelector('#liga-j1');
      const j2 = root.querySelector('#liga-j2');
      type(j1, 'Rina');
      expect(startButton(root).getAttribute('aria-disabled')).toBe('true'); // one name is not enough
      type(j2, 'Hadi');
      // the same nodes: typing must not have rebuilt the screen
      expect(startButton(root)).toBe(start);
      expect(root.querySelector('#liga-j2')).toBe(j2);
      expect(start.hasAttribute('aria-disabled')).toBe(false);
      expect(start.hasAttribute('aria-busy')).toBe(false);
      expect(document.activeElement).toBe(j2);
      expect(j2.selectionStart).toBe(4);
      start.click();
      await waitUntil(() => client.calls.some(([n]) => n === 'liga_start_final'));
      expect(client.calls.find(([n]) => n === 'liga_set_final_judges')[1]).toMatchObject({
        p_judge_1: 'Rina',
        p_judge_2: 'Hadi',
      });
    });
    it('goes back to unavailable when a name is cleared again', async () => {
      const { root } = await mount(noTie());
      type(root.querySelector('#liga-j1'), 'Rina');
      type(root.querySelector('#liga-j2'), 'Hadi');
      type(root.querySelector('#liga-j2'), '  ');
      expect(startButton(root).getAttribute('aria-disabled')).toBe('true');
      expect(startButton(root).hasAttribute('aria-busy')).toBe(false);
    });
  });
});

describe('the Liga Seduh organiser screen: the guided tour', () => {
  it('offers the setup tour before the draw and the play tour after it, each with its own button', async () => {
    const tourTitle = async (tables) => {
      const { root } = await mount(tables);
      root.querySelector('[data-tour-help]').click();
      const title = document.querySelector('.tour-title').textContent;
      endActiveTour();
      document.body.innerHTML = '';
      return title;
    };
    expect(await tourTitle({ event_entries: entries })).toBe('Setting up a Liga');
    expect(await tourTitle(playing(false))).toBe('Running the Liga');
  });
  const step = (title) => playTourSteps.find((st) => st.title === title).target;
  it('the table, Final and rounds anchors are on the page once every match is in', async () => {
    const { root } = await mount(playing(true));
    for (const title of ['One round at a time', 'The league table', 'The Final'])
      expect(root.querySelector(step(title)), title).not.toBeNull();
  });
  it('the vote step points at a counter inside an OPEN round, and finds none once the round is folded away', async () => {
    const { root } = await mount(playing(false));
    const counter = root.querySelector(step('Count the votes per cup'));
    expect(counter).not.toBeNull();
    expect(counter.closest('details').open).toBe(true);
    // the organiser folds the round: the highlight must not land on a hidden counter (the tour skips the step instead)
    const round = root.querySelector('[data-tour="liga-round"]');
    round.open = false;
    expect(root.querySelector(step('Count the votes per cup'))).toBeNull();
    expect(root.querySelector(step('Someone did not come'))).toBeNull();
  });
  it('the tour names the classes the match card really uses for the vote counter and the no-show control', async () => {
    const card = await import('./matchCard.js');
    const { renderMatchCard } = card;
    const triad = {
      id: 'm9',
      round: 1,
      position: 1,
      type: 'triad',
      brewerIds: ['a', 'b', 'c'],
      counts: {},
      confirmed: false,
    };
    const el = renderMatchCard(triad, {
      nameOf: (id) => id,
      handlers: { setVotes() {}, pickJudge() {}, markAbsent() {}, confirmResult() {}, reopen() {} },
    });
    expect(el.querySelector('.liga-counter')).not.toBeNull();
    expect(el.querySelector('.liga-absent')).not.toBeNull();
  });
});

describe('the Liga Seduh organiser screen: regressions found in review', () => {
  it('the spoken status line sits beside the screen, survives every re-render, and says the total', async () => {
    const { root, client } = await mount(playing(false));
    const status = root.previousElementSibling;
    expect(status?.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    root.querySelector('[data-match="m1"] .liga-less[aria-label*="Ana"]').click();
    // the screen was rebuilt by that tap; the status line is the SAME node, still on the page, now holding the words
    expect(root.previousElementSibling).toBe(status);
    expect(status.isConnected).toBe(true);
    expect(status.textContent).toContain('Ana: 0 votes.');
    expect(status.textContent).toContain('2 of 3 votes in.');
    expect(root.contains(status)).toBe(false);
    // let the queued write land before the test ends, so it cannot re-render during the next test
    await waitUntil(() => client.calls.some(([n]) => n === 'liga_set_votes'));
    await new Promise((r) => setTimeout(r, 150));
  });
  it('two quick taps on one cup send 1 then 2 (the second reads the first, no vote is lost)', async () => {
    const tables = playing(false);
    tables.liga_vote_counts = [];
    const { root, client } = await mount(tables);
    const cup = () => root.querySelector('[data-match="m1"] [data-cup="eAna"]');
    cup().click();
    cup().click();
    await waitUntil(() => client.calls.filter(([n]) => n === 'liga_set_votes').length >= 2);
    expect(client.calls.filter(([n]) => n === 'liga_set_votes').map(([, a]) => a.p_votes)).toEqual([
      1, 2,
    ]);
  });
  it('a reload that was already under way never puts a count back under a tap made while it ran', async () => {
    const tables = playing(false);
    tables.liga_vote_counts = [];
    const { root, client, release } = await mountWithGatedVoteRead(tables);
    const cup = () => root.querySelector('[data-match="m1"] [data-cup="eAna"]');
    const shown = () => cup().querySelector('.liga-cup-count').textContent;
    cup().click(); // 1: its write applies, then the reload that follows reads the votes (held at the gate)
    await waitUntil(() => client.calls.filter(([n]) => n === 'liga_set_votes').length >= 1);
    await waitUntil(() => release.held());
    cup().click(); // 2: laid on the screen at once
    expect(shown()).toBe('2');
    // write 2 goes all the way through (applied, queue cleared) while the reload is still held
    await waitUntil(() => client.calls.filter(([n]) => n === 'liga_set_votes').length >= 2);
    await new Promise((r) => setTimeout(r, 50));
    release.open(); // the held reload now finishes: it read the votes BEFORE write 2, and the queue is empty both times
    await new Promise((r) => setTimeout(r, 0));
    expect(shown()).toBe('2'); // never back to 1: the next tap would then have added to 1 and lost a vote
    expect(client.calls.filter(([n]) => n === 'liga_set_votes').map(([, a]) => a.p_votes)).toEqual([
      1, 2,
    ]);
  });
  it('a round the organiser closed stays closed when a tap re-renders the screen', async () => {
    const tables = playing(false);
    tables.liga_vote_counts = [];
    const { root } = await mount(tables);
    const round = root.querySelector('details');
    expect(round.open).toBe(true);
    round.open = false;
    round.dispatchEvent(new Event('toggle'));
    // a vote tap re-renders (the cup is in a closed round, so click it through the DOM)
    root.querySelector('[data-match="m1"] [data-cup="eAna"]').click();
    expect(
      root.querySelector('[data-match="m1"] [data-cup="eAna"] .liga-cup-count').textContent,
    ).toContain('1');
    expect(root.querySelector('details').open).toBe(false);
  });

  it('before anything is scored a newcomer is a redraw; changing the rounds alone sends nothing', async () => {
    const fresh = await mount(playing(false));
    expect(fresh.root.textContent).toContain('Add a brewer or change the rounds');
    expect(fresh.root.textContent).not.toContain('Late arrival');
    const select = fresh.root.querySelector('#liga-rounds');
    select.value = select.options[0].value;
    select.dispatchEvent(new Event('change'));
    await waitUntil(() => false, 100);
    expect(fresh.client.calls.some(([n]) => n === 'liga_start_event')).toBe(false);
    [...fresh.root.querySelectorAll('button')]
      .find((b) => b.textContent === 'Redraw the rounds')
      .click();
    await waitUntil(() => fresh.client.calls.some(([n]) => n === 'liga_start_event'));
    const names = fresh.client.calls.map(([n]) => n);
    expect(names.indexOf('liga_save_settings')).toBeLessThan(names.indexOf('liga_start_event'));
  });
  it('once a match is confirmed a newcomer is a late arrival into the next round, not a redraw', async () => {
    const tables = playing(true);
    tables.event_entries = [...entries, { id: 'eEko', display_name: 'Eko', withdrawn: false }];
    tables.liga_matches = [
      ...tables.liga_matches,
      {
        id: 'm3',
        round: 2,
        position: 1,
        type: 'triad',
        is_final: false,
        judge_vote_entry_id: null,
        confirmed_at: null,
      },
      {
        id: 'm4',
        round: 2,
        position: 2,
        type: 'rest',
        is_final: false,
        judge_vote_entry_id: null,
        confirmed_at: null,
      },
    ];
    tables.liga_seats = [
      ...tables.liga_seats,
      { match_id: 'm3', entry_id: 'eAna', position: 1 },
      { match_id: 'm3', entry_id: 'eBima', position: 2 },
      { match_id: 'm3', entry_id: 'eCitra', position: 3 },
      { match_id: 'm4', entry_id: 'eDewi', position: 1 },
    ];
    const { root } = await mount(tables);
    expect(root.textContent).toContain('Late arrival');
    expect(root.textContent).toContain('Join Eko from round 2');
    expect(root.textContent).not.toContain('Add a brewer or change the rounds');
  });
});
