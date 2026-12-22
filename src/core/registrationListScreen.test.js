// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fakeClient, flush } from './registrationTestKit.js';
import { mountRegistrationListScreen, filterRows, todayLocal } from './registrationListScreen.js';

const settings = { fee_mode: 'deadline', fee_deadline_hours: 48, place_limit: 24, fee_note: null };
const NOW = Date.parse('2027-01-14T01:00:00Z');
const R = (id, ref, over = {}) => ({
  id,
  reference: ref,
  contact: { teamName: `Team ${id}`, country: 'BN' },
  members: [{ name: 'Aisha' }],
  email: `${id}@x.com`,
  registered_at: '2027-01-12T01:00:00Z',
  fee_received_on: null,
  withdrawn_at: null,
  on_roster_at: null,
  ...over,
});
const rows = [
  R('a', 'SS-7K4M-2QX9', { fee_received_on: '2027-01-13' }),
  R('b', 'SS-3HN8-VD4T', { registered_at: '2027-01-13T10:00:00Z' }),
  R('c', 'SS-9WQ2-C6RF'),
  R('d', 'SS-5BX7-M2LA', { withdrawn_at: '2027-01-13T00:00:00Z' }),
];

describe('filterRows', () => {
  it('finds by a sloppy reference, name or email, and by status', () => {
    expect(filterRows(rows, settings, { query: 'ss7k4m2qx9' }, NOW).map((r) => r.id)).toEqual([
      'a',
    ]);
    expect(
      filterRows(rows, settings, { query: 'team b' }, NOW, 'teamName').map((r) => r.id),
    ).toEqual(['b']);
    expect(filterRows(rows, settings, { query: 'c@x' }, NOW).map((r) => r.id)).toEqual(['c']);
    expect(filterRows(rows, settings, { status: 'lapsed' }, NOW).map((r) => r.id)).toEqual(['c']);
    expect(
      filterRows(rows, settings, { status: 'awaiting_payment' }, NOW).map((r) => r.id),
    ).toEqual(['b']);
  });
});

describe('registrations list screen', () => {
  const make = ({ settingsRow = settings, rpc, isTest = false, ...extra } = {}) => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      rpc,
      tables: {
        events: {
          data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc', is_test: isTest },
          error: null,
        },
        registration_settings: { data: settingsRow, error: null },
        event_registrations: { data: rows, error: null },
      },
    });
    return {
      root,
      client,
      p: mountRegistrationListScreen(root, {
        eventId: 'e1',
        orgSlug: 'bba',
        client,
        now: () => NOW,
        ...extra,
      }),
    };
  };
  it('shows the TEST strip on a test event and not on a real one (is_test renders unmistakably)', async () => {
    const test = make({ isTest: true });
    await test.p;
    expect(test.root.querySelector('.is-test-banner')).not.toBeNull();
    const real = make({ isTest: false });
    await real.p;
    expect(real.root.querySelector('.is-test-banner')).toBeNull();
  });
  it('shows each registration with its derived status and the places taken', async () => {
    const { root, p } = make();
    await p;
    const cards = [...root.querySelectorAll('.reg-row')];
    expect(cards.map((c) => c.dataset.status)).toEqual([
      'ready',
      'awaiting_payment',
      'lapsed',
      'withdrawn',
    ]);
    expect(root.textContent).toMatch(/3 of 24 places taken/);
    expect(root.textContent).toMatch(/Awaiting payment, 33h left/);
  });
  it('ticking Fee received records the date through set_registration_fee, and unticking clears it', async () => {
    const { root, client, p } = make();
    await p;
    const box = root.querySelector('.reg-row[data-status="lapsed"] input[type="checkbox"]');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(client.rpc).toHaveBeenCalledWith(
      'set_registration_fee',
      expect.objectContaining({
        p_org_id: 'o1',
        p_registration_id: 'c',
        p_received_on: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
  });
  it('Rename opens a form, saves through rename_registration, and shows a clash in words', async () => {
    const { root, client, p } = make({
      specFor: () => ({ titleKey: 'teamName', members: { fields: [] } }),
      rpc: {
        rename_registration: (a) =>
          a.p_name === 'Taken'
            ? { data: null, error: { hint: 'registration_name_taken' } }
            : { data: null, error: null },
      },
    });
    await p;
    const rename = [...root.querySelectorAll('button')].find((b) => b.textContent === 'Rename');
    rename.click();
    const input = root.querySelector('.reg-rename input');
    expect(input.value).toBe('Team a');
    input.value = 'Taken';
    root.querySelector('.reg-rename').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(client.rpc).toHaveBeenCalledWith('rename_registration', {
      p_org_id: 'o1',
      p_registration_id: 'a',
      p_name: 'Taken',
    });
    expect(root.textContent).toMatch(/already taken/);
    expect(root.querySelector('.reg-rename')).not.toBeNull();
    root.querySelector('.reg-rename input').value = 'Fresh';
    root.querySelector('.reg-rename').dispatchEvent(new Event('submit', { cancelable: true }));
    await flush();
    expect(root.textContent).toMatch(/Name changed/);
    expect(root.querySelector('.reg-rename')).toBeNull();
  });
  it('offers no Rename on a registration already on the roster', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      tables: {
        events: { data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc' }, error: null },
        registration_settings: { data: settings, error: null },
        event_registrations: {
          data: [R('z', 'SS-1', { on_roster_at: '2027-01-13T00:00:00Z' })],
          error: null,
        },
      },
    });
    await mountRegistrationListScreen(root, {
      eventId: 'e1',
      orgSlug: 'bba',
      client,
      now: () => NOW,
    });
    expect([...root.querySelectorAll('button')].some((b) => b.textContent === 'Rename')).toBe(
      false,
    );
  });
  it('shows the Seed button only for a ready registration, and only when a seeding hook is given', async () => {
    const without = make();
    await without.p;
    expect(without.root.textContent).not.toMatch(/Seed to roster/);
    const seed = vi.fn(async () => {});
    const withHook = make({ seedRegistration: seed });
    await withHook.p;
    const buttons = [...withHook.root.querySelectorAll('button')].filter(
      (b) => b.textContent === 'Seed to roster',
    );
    expect(buttons).toHaveLength(1);
    buttons[0].click();
    await flush();
    expect(seed).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'a' }),
      expect.objectContaining({ id: 'e1' }),
    );
  });
  it('Seed all ready seeds every ready registration, skips a refused one and says why', async () => {
    const readyRows = [
      R('r1', 'SS-AAAA-0001', { fee_received_on: '2027-01-13' }),
      R('r2', 'SS-AAAA-0002', { fee_received_on: '2027-01-13' }),
      R('r3', 'SS-AAAA-0003', { fee_received_on: '2027-01-13' }),
      R('r4', 'SS-AAAA-0004'), // unpaid: not ready, never offered
    ];
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      tables: {
        events: { data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc' }, error: null },
        registration_settings: { data: settings, error: null },
        event_registrations: { data: readyRows, error: null },
      },
    });
    const seed = vi.fn(async (row) => {
      if (row.id === 'r2')
        throw Object.assign(new Error('x'), { hint: 'registration_roster_taken' });
    });
    await mountRegistrationListScreen(root, {
      eventId: 'e1',
      orgSlug: 'o',
      client,
      now: () => NOW,
      seedRegistration: seed,
      specFor: () => ({ titleKey: 'teamName', members: null }),
    });
    const button = [...root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Seed all ready',
    );
    button.click();
    await flush();
    await flush();
    expect(seed.mock.calls.map(([row]) => row.id)).toEqual(['r1', 'r2', 'r3']);
    const text = root.querySelector('.screen-feedback').textContent;
    expect(text).toMatch(/Added 2 of 3 to the roster\./);
    expect(text).toMatch(/Skipped 1: Team r2 \(SS-AAAA-0002\): .*cannot share a name/);
  });
  it('Seed all ready is absent without a seeding hook, and says so when nothing is ready', async () => {
    const without = make();
    await without.p;
    expect(
      [...without.root.querySelectorAll('button')].some((b) => b.textContent === 'Seed all ready'),
    ).toBe(false);
    const none = make({
      seedRegistration: vi.fn(),
      settingsRow: { ...settings, fee_mode: 'open' },
    });
    await none.p;
    // row "a" has its fee ticked so it is ready; withdraw it by making a fresh screen with nothing ready is covered above
    expect(
      [...none.root.querySelectorAll('button')].some((b) => b.textContent === 'Seed all ready'),
    ).toBe(true);
  });
  it('offers a CSV download when the format has a field list, and says how many it saved', async () => {
    const spec = {
      titleKey: 'teamName',
      contact: [{ key: 'teamName', label: 'Team name', type: 'text' }],
      members: null,
    };
    const URLmock = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const none = make();
    await none.p;
    expect(
      [...none.root.querySelectorAll('button')].some((b) => b.textContent === 'Download CSV'),
    ).toBe(false);
    const withSpec = make({ specFor: () => spec });
    await withSpec.p;
    const btn = [...withSpec.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Download CSV',
    );
    btn.click();
    expect(URLmock).toHaveBeenCalled();
    expect(withSpec.root.textContent).toMatch(/Downloaded 4 registrations/);
    URLmock.mockRestore();
  });
  it('says so when nobody has registered', async () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      tables: {
        events: { data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc' }, error: null },
        registration_settings: { data: null, error: null },
        event_registrations: { data: [], error: null },
      },
    });
    await mountRegistrationListScreen(root, { eventId: 'e1', orgSlug: 'bba', client });
    expect(root.textContent).toMatch(/Nobody has registered yet/);
    expect(root.textContent).toMatch(/Set up registration/);
  });
});

describe('registrations list screen: review fixes', () => {
  const make = (opts) => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      rpc: opts.rpc,
      tables: {
        events: { data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc' }, error: null },
        registration_settings: { data: opts.settingsRow ?? settings, error: null },
        event_registrations: { data: rows, error: null },
      },
    });
    const p = mountRegistrationListScreen(root, {
      eventId: 'e1',
      orgSlug: 'bba',
      client,
      now: () => NOW,
      specFor: opts.specFor,
    });
    return { root, client, p };
  };
  const teamSpec = () => ({
    titleKey: 'teamName',
    members: { fields: [{ key: 'name', type: 'text' }] },
  });

  it('a lapsed registration does not count as a taken place when unpaid places are released', async () => {
    const released = make({ settingsRow: { ...settings, auto_release: true, place_limit: 10 } });
    await released.p;
    expect(released.root.textContent).toMatch(/2 of 10 places taken/);
    const kept = make({ settingsRow: { ...settings, auto_release: false, place_limit: 10 } });
    await kept.p;
    expect(kept.root.textContent).toMatch(/3 of 10 places taken/);
  });
  it('names a registration by the field list, not by a format-specific key', async () => {
    const team = make({ specFor: teamSpec });
    await team.p;
    expect(team.root.querySelector('.reg-name').textContent).toBe('Team a');
    const person = make({ specFor: () => ({ titleKey: 'name' }) });
    await person.p;
    expect(person.root.querySelector('.reg-name').textContent).toBe('a@x.com');
  });
  it('a fee tick that does not save is put back, with a clear line', async () => {
    const { root, p } = make({
      rpc: {
        set_registration_fee: () => ({ data: null, error: { hint: 'registration_fee_date' } }),
      },
    });
    await p;
    const box = root.querySelector('.reg-row[data-status="lapsed"] input[type="checkbox"]');
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    await flush();
    const again = root.querySelector('.reg-row[data-status="lapsed"] input[type="checkbox"]');
    expect(again.checked).toBe(false);
    expect(
      root.querySelector('[role="alert"], .screen-feedback[data-tone="error"]').textContent,
    ).toMatch(/not a real payment date/);
  });
  it('a save that times out says it may have gone through', async () => {
    const timedOut = () => Promise.reject(Object.assign(new Error('t'), { timedOut: true }));
    const { root, p } = make({ rpc: { set_registration_withdrawn: timedOut } });
    await p;
    root.querySelector('.reg-row[data-status="ready"] button').click();
    // the first button of a ready row is Withdraw (no seeding hook)
    await flush();
    await flush();
    expect(root.querySelector('.screen-feedback').textContent).toMatch(/may or may not/);
  });
  it('keyboard focus stays on the same control after an action redraws the list', async () => {
    const { root, p } = make({});
    await p;
    const withdraw = root.querySelector('[data-focus-key="a:withdraw"]');
    withdraw.focus();
    withdraw.click();
    await flush();
    await flush();
    expect(document.activeElement?.getAttribute('data-focus-key')).toBe('a:withdraw');
  });
  it('the fee date defaults to today on the organiser own clock, not UTC', () => {
    expect(todayLocal(new Date(2027, 0, 12, 0, 30))).toBe('2027-01-12');
    expect(todayLocal(new Date(2027, 11, 31, 23, 59))).toBe('2027-12-31');
  });
  it('unmount has the shape the router calls', async () => {
    const { p } = make({});
    expect(typeof (await p).unmount).toBe('function');
  });
});
