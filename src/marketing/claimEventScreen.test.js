// The event claim page, driven with a fake `api`; the flow helpers and the two API calls are tested here too.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { filterPeople, mountClaimEventScreen } from './claimEventScreen.js';
import { readClaimToken, readEventClaimToken } from './claimFlow.js';
import { createClaimApi } from './claimApi.js';

const EVENT_TOKEN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNO_-';
const KEY = 'a'.repeat(64);
const person = (name, state = 'open', n = 1) => ({
  key: String(n).repeat(64).slice(0, 64),
  name,
  state,
});
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
};
function mount(api, onMinted = vi.fn()) {
  const root = document.createElement('div');
  document.body.append(root);
  const screen = mountClaimEventScreen(root, { api, eventToken: EVENT_TOKEN, onMinted });
  return { root, screen, onMinted };
}
const roster = (people) => ({
  ok: true,
  eventName: 'BSRC Cup',
  eventDate: '2026-12-20',
  organiserName: 'Brunei Org',
  people,
});
afterEach(() => {
  document.body.replaceChildren();
});

describe('the fragment', () => {
  it('reads an event token only after "event/", and a personal token never reads as one', () => {
    expect(readEventClaimToken(`#event/${EVENT_TOKEN}`)).toBe(EVENT_TOKEN);
    expect(readEventClaimToken(`#${EVENT_TOKEN}`)).toBeNull();
    expect(readEventClaimToken('#event/short')).toBeNull();
    expect(readClaimToken(`#event/${EVENT_TOKEN}`)).toBeNull();
  });
});

describe('filterPeople', () => {
  it('matches anywhere in the name, ignoring case; a blank box shows everyone', () => {
    const all = [person('Aisha Rahman', 'open', 1), person('Ben Lim', 'open', 2)];
    expect(filterPeople(all, 'RAH').map((p) => p.name)).toEqual(['Aisha Rahman']);
    expect(filterPeople(all, '  ')).toHaveLength(2);
    expect(filterPeople(all, 'zzz')).toEqual([]);
  });
});

describe('the page', () => {
  it('lists the names, makes only OPEN ones tappable, and writes names as text', async () => {
    const api = {
      eventRoster: vi.fn(async () =>
        roster([
          person('<b>Aisha</b>', 'open', 1),
          person('Ben', 'claimed', 2),
          person('Cara', 'waiting', 3),
        ]),
      ),
    };
    const { root } = mount(api);
    await flush();
    const buttons = [...root.querySelectorAll('.claim-name')];
    expect(buttons.map((b) => b.disabled)).toEqual([false, true, true]);
    expect(root.querySelector('.claim-names').innerHTML).not.toContain('<b>');
    expect(root.textContent).toContain('Claimed');
    expect(root.textContent).toContain('Waiting for approval');
    expect(root.textContent).toContain('BSRC Cup');
  });

  it('turns a tap into a minted token and hands it on', async () => {
    const api = {
      eventRoster: vi.fn(async () => roster([person('Aisha', 'open', 1)])),
      mintFromEvent: vi.fn(async () => ({ ok: true, token: 'T'.repeat(43) })),
    };
    const { root, onMinted } = mount(api);
    await flush();
    root.querySelector('.claim-name').click();
    await flush();
    expect(api.mintFromEvent).toHaveBeenCalledWith(EVENT_TOKEN, person('Aisha', 'open', 1).key);
    expect(onMinted).toHaveBeenCalledWith('T'.repeat(43));
  });

  it('says why a tap failed and lets the person try another name', async () => {
    const api = {
      eventRoster: vi.fn(async () =>
        roster([person('Aisha', 'open', 1), person('Ben', 'open', 2)]),
      ),
      mintFromEvent: vi.fn(async () => ({ ok: false, hint: 'has_personal_link' })),
    };
    const { root, onMinted } = mount(api);
    await flush();
    root.querySelector('.claim-name').click();
    await flush();
    expect(onMinted).not.toHaveBeenCalled();
    expect(root.querySelector('#claim-event-feedback').textContent).toMatch(/personal link/);
    expect([...root.querySelectorAll('.claim-name')].every((b) => !b.disabled)).toBe(true);
  });

  it('ignores a second tap while one is in flight', async () => {
    let release;
    const api = {
      eventRoster: vi.fn(async () => roster([person('Aisha', 'open', 1)])),
      mintFromEvent: vi.fn(() => new Promise((r) => (release = r))),
    };
    const { root } = mount(api);
    await flush();
    const b = root.querySelector('.claim-name');
    b.click();
    b.click();
    expect(api.mintFromEvent).toHaveBeenCalledTimes(1);
    release({ ok: false, hint: 'too_many' });
    await flush();
  });

  it('shows a search box only for a long list, and filters with it', async () => {
    const many = Array.from({ length: 14 }, (_, i) => person(`Name ${i}`, 'open', (i % 9) + 1));
    const api = { eventRoster: vi.fn(async () => roster(many)) };
    const { root } = mount(api);
    await flush();
    const box = root.querySelector('#claim-event-filter');
    expect(box).not.toBeNull();
    box.value = 'name 13';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    expect(root.querySelectorAll('.claim-name')).toHaveLength(1);
  });

  it('ends cleanly for a bad link, an expired link and an empty list', async () => {
    for (const [answer, text] of [
      [{ ok: false, hint: 'link_invalid' }, /not valid/],
      [{ ok: false, hint: 'link_expired' }, /expired/],
      [roster([]), /No names are listed yet/],
    ]) {
      const { root } = mount({ eventRoster: async () => answer });
      await flush();
      expect(root.textContent).toMatch(text);
      expect(root.querySelector('.claim-name')).toBeNull();
    }
  });
});

describe('the two calls', () => {
  it('eventRoster cleans what the door returns', async () => {
    const client = {
      rpc: async () => ({
        data: {
          status: 'ok',
          event_name: 'E',
          people: [
            { key: KEY, name: ' Aisha ', state: 'weird' },
            { key: 'bad', name: 'X', state: 'open' },
            { key: KEY, name: '', state: 'open' },
          ],
        },
        error: null,
      }),
    };
    const out = await createClaimApi({ client }).eventRoster(EVENT_TOKEN);
    expect(out.people).toEqual([{ key: KEY, name: 'Aisha', state: 'claimed' }]);
    const expired = createClaimApi({
      client: { rpc: async () => ({ data: { status: 'expired' }, error: null }) },
    });
    expect(await expired.eventRoster(EVENT_TOKEN)).toEqual({ ok: false, hint: 'link_expired' });
  });

  it('mintFromEvent returns a token only when it is shaped like one', async () => {
    const run = (data) =>
      createClaimApi({
        client: { functions: { invoke: async () => ({ data, error: null }) } },
      }).mintFromEvent(EVENT_TOKEN, KEY);
    expect(await run({ ok: true, token: 'T'.repeat(43) })).toEqual({
      ok: true,
      token: 'T'.repeat(43),
    });
    expect((await run({ ok: true, token: 'nope' })).ok).toBe(false);
  });
});
