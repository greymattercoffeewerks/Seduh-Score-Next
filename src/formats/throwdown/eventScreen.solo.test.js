// @vitest-environment jsdom
// The solo round module on the organiser screen: its setup (three bye styles, the event's own reasons), the card of a
// solo match (no vote buttons, "went through", and with elimination a reason and a second tap), and that an event without
// the module draws none of it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import { _clearAllForTests } from '../../core/db.js';
import { _resetOutboxOwnerForTests, listAllOperations } from '../../core/outbox.js';
import { mountThrowdownEventScreen } from './eventScreen.js';

const EVENT = { id: 'ev', org_id: 'org', format: 'throwdown', name: 'Rehearsal', is_test: true };

function clientWith(tables, event = EVENT) {
  return {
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
    rpc: async () => ({ error: null, status: 200 }),
  };
}

let cleanup;
afterEach(() => cleanup?.());

async function mount(tables) {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = await mountThrowdownEventScreen(root, {
    eventId: 'ev',
    client: clientWith({ events: [EVENT], ...tables }),
    handlers: {},
  });
  cleanup = screen.unmount;
  return root;
}

beforeEach(async () => {
  await _clearAllForTests();
  _resetOutboxOwnerForTests();
  document.body.innerHTML = '';
});

// The decision also queues a live publish. The refreshed card appears after
// both writes, so the second cannot land in the next test's empty outbox.
async function waitForSoloSync(root) {
  await vi.waitFor(() =>
    expect(root.querySelector('.td-solo')?.textContent).toContain('Waiting to sync.'),
  );
}

const names = ['Ana', 'Bima', 'Citra'];
const entries = names.map((n) => ({ id: `e${n}`, display_name: n, withdrawn: false }));
const byText = (root, text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === text);
const field = (root, key) => root.querySelector(`[data-focus-key="${key}"]`);

describe('setting up the bye style', () => {
  it('offers three styles, a true bye first, with no reasons until elimination is chosen', async () => {
    const root = await mount({ event_entries: entries });
    expect(field(root, 'td-bye-bye').checked).toBe(true);
    expect(field(root, 'td-bye-solo').checked).toBe(false);
    expect(field(root, 'td-bye-solo_elimination').checked).toBe(false);
    expect(field(root, 'td-solo-reasons')).toBeNull();
    expect(root.textContent).toContain('goes through without brewing');
  });

  it('choosing elimination shows the reasons (the defaults) and the revive choice', async () => {
    const root = await mount({ event_entries: entries });
    const radio = field(root, 'td-bye-solo_elimination');
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    expect(field(root, 'td-solo-reasons').value).toBe('Over time\nRule breach');
    expect(field(root, 'td-solo-revive').checked).toBe(false);
  });

  it('a saved setup is shown as saved, with the event’s own reasons', async () => {
    const root = await mount({
      event_entries: entries,
      td_settings: [
        {
          event_id: 'ev',
          judge_count: 3,
          third_place: true,
          seeding_mode: 'random',
          modules: {
            solo_round: { elimination: true, reasons: ['Wrong recipe'], revive_failed: true },
          },
        },
      ],
    });
    expect(field(root, 'td-bye-solo_elimination').checked).toBe(true);
    expect(field(root, 'td-solo-reasons').value).toBe('Wrong recipe');
    expect(field(root, 'td-solo-revive').checked).toBe(true);
  });

  it('the plan follows the chosen style and says a solo round, not a bye', async () => {
    const root = await mount({ event_entries: entries });
    expect(root.textContent).toContain('1 bye');
    const radio = field(root, 'td-bye-solo');
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
    expect(root.textContent).toContain('1 solo round');
    expect(root.textContent).not.toContain('1 bye');
  });
});

function soloTables({ elimination = false, decided = null } = {}) {
  return {
    event_entries: entries,
    td_settings: [
      {
        event_id: 'ev',
        judge_count: 3,
        third_place: true,
        seeding_mode: 'random',
        modules: {
          solo_round: {
            elimination,
            reasons: elimination ? ['Over time', 'Wrong recipe'] : [],
            revive_failed: false,
          },
        },
      },
    ],
    td_rounds: [{ id: 'r1', position: 1, kind: 'pair', phase: 'main' }],
    td_matches: [
      {
        id: 'm1',
        round_id: 'r1',
        position: 1,
        result_kind: 'votes',
        confirmed_at: 't',
        walkover_winner_position: null,
        solo: false,
      },
      {
        id: 'm2',
        round_id: 'r1',
        position: 2,
        result_kind: decided ? 'solo' : null,
        confirmed_at: decided ? 't' : null,
        walkover_winner_position: null,
        solo: true,
        solo_outcome: decided?.outcome ?? null,
        solo_reason: decided?.reason ?? null,
      },
    ],
    td_slots: [
      { id: 'a1', match_id: 'm1', position: 1, entry_id: 'eAna' },
      { id: 'a2', match_id: 'm1', position: 2, entry_id: 'eBima' },
      { id: 'c1', match_id: 'm2', position: 1, entry_id: 'eCitra' },
      { id: 'c2', match_id: 'm2', position: 2, entry_id: null },
    ],
    td_votes: [
      { id: 'v1', match_id: 'm1', slot_id: 'a1', created_at: '1' },
      { id: 'v2', match_id: 'm1', slot_id: 'a1', created_at: '2' },
      { id: 'v3', match_id: 'm1', slot_id: 'a2', created_at: '3' },
    ],
  };
}

describe('a solo round on the console', () => {
  it('shows one card with no vote button and no versus line', async () => {
    const root = await mount(soloTables());
    const card = root.querySelector('.td-solo');
    expect(card.textContent).toContain('Citra: solo round');
    expect(card.querySelectorAll('.td-vote')).toHaveLength(0);
    expect(card.textContent).not.toContain(' vs ');
    expect(byText(root, 'Citra went through')).toBeTruthy();
    // no elimination here: no way to fail them
    expect(card.querySelector('select')).toBeNull();
  });

  it('"went through" queues one td_confirm_solo with the outcome and no reason', async () => {
    const root = await mount(soloTables());
    byText(root, 'Citra went through').click();
    await waitForSoloSync(root);
    const ops = (await listAllOperations()).filter((o) => o.type === 'td_confirm_solo');
    expect(ops).toHaveLength(1);
    expect(ops[0].payload).toMatchObject({
      p_match_id: 'm2',
      p_outcome: 'advanced',
      p_reason: null,
    });
  });

  it('with elimination, a failure needs a reason from the list and a second tap', async () => {
    const root = await mount(soloTables({ elimination: true }));
    const failed = byText(root, 'Citra failed');
    expect(failed.getAttribute('aria-disabled')).toBe('true');
    const select = field(root, 'td-solo-reason-m2');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Choose a reason',
      'Over time',
      'Wrong recipe',
    ]);
    select.value = 'Wrong recipe';
    select.dispatchEvent(new Event('change'));
    byText(root, 'Citra failed').click();
    // nothing is sent yet: the second tap confirms
    expect(await listAllOperations()).toHaveLength(0);
    expect(root.textContent).toContain('Citra is out of the event (Wrong recipe)?');
    byText(root, 'Yes, mark out').click();
    await waitForSoloSync(root);
    const ops = (await listAllOperations()).filter((o) => o.type === 'td_confirm_solo');
    expect(ops).toHaveLength(1);
    expect(ops[0].payload).toMatchObject({ p_outcome: 'failed', p_reason: 'Wrong recipe' });
  });

  it('keeping them in sends nothing', async () => {
    const root = await mount(soloTables({ elimination: true }));
    const select = field(root, 'td-solo-reason-m2');
    select.value = 'Over time';
    select.dispatchEvent(new Event('change'));
    byText(root, 'Citra failed').click();
    byText(root, 'Keep them in').click();
    expect(await listAllOperations()).toHaveLength(0);
    expect(byText(root, 'Citra failed')).toBeTruthy();
  });

  it('a decided solo round is in the bracket, and the console (only) says why a brewer is out', async () => {
    const root = await mount(
      soloTables({ elimination: true, decided: { outcome: 'failed', reason: 'Over time' } }),
    );
    expect(root.querySelector('.td-solo')).toBeNull();
    expect(root.textContent).toContain('Citra (solo round)');
    expect(root.textContent).toContain('Citra — Out: Over time');
  });

  it('an event without the module draws no solo wording on a bracket that has a true bye', async () => {
    const t = soloTables();
    const root = await mount({
      ...t,
      td_settings: [{ ...t.td_settings[0], modules: {} }],
      td_matches: t.td_matches.map((m) =>
        m.id === 'm2' ? { ...m, solo: false, result_kind: 'bye', confirmed_at: 't' } : m,
      ),
    });
    expect(root.querySelector('.td-solo')).toBeNull();
    expect(root.textContent).toContain('Citra');
    const bracket = [...root.querySelectorAll('section, article')].filter((n) =>
      n.textContent.includes('Citra'),
    );
    expect(bracket.length).toBeGreaterThan(0);
    // the setup radios name the module by design; no card or bracket line may
    expect(
      bracket.every((n) => !/solo round to record|\(solo round\)|— Out/i.test(n.textContent)),
    ).toBe(true);
  });

  it('failing a brewer needs a reason first: the button sends nothing, and the confirm moves focus', async () => {
    const root = await mount(soloTables({ elimination: true }));
    byText(root, 'Citra failed').click();
    expect(await listAllOperations()).toHaveLength(0);
    expect(root.textContent).not.toContain('Yes, mark out');
    const select = field(root, 'td-solo-reason-m2');
    select.value = 'Over time';
    select.dispatchEvent(new Event('change'));
    byText(root, 'Citra failed').click();
    expect(document.activeElement?.id).toBe('td-solo-fail-ok-m2');
    byText(root, 'Keep them in').click();
    expect(document.activeElement?.id).toBe('td-solo-fail-m2');
    expect(await listAllOperations()).toHaveLength(0);
  });
});
