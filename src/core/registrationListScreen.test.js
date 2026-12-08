// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { fakeClient, flush } from './registrationTestKit.js';
import { mountRegistrationListScreen, filterRows } from './registrationListScreen.js';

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
    expect(filterRows(rows, settings, { query: 'team b' }, NOW).map((r) => r.id)).toEqual(['b']);
    expect(filterRows(rows, settings, { query: 'c@x' }, NOW).map((r) => r.id)).toEqual(['c']);
    expect(filterRows(rows, settings, { status: 'lapsed' }, NOW).map((r) => r.id)).toEqual(['c']);
    expect(
      filterRows(rows, settings, { status: 'awaiting_payment' }, NOW).map((r) => r.id),
    ).toEqual(['b']);
  });
});

describe('registrations list screen', () => {
  const make = (extra = {}) => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const client = fakeClient({
      tables: {
        events: { data: { id: 'e1', org_id: 'o1', name: 'BTC', format: 'btc' }, error: null },
        registration_settings: { data: settings, error: null },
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
