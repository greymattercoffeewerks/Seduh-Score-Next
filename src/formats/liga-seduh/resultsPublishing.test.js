import { describe, it, expect } from 'vitest';
import { buildLigaPayload, publishBlocker, BLOCKER_WORDS } from './resultsPublishing.js';

const names = ['Alya', 'Bima', 'Citra', 'Dewi', 'Eko', 'Farah'];
const entries = names.map((display_name, i) => ({
  id: `e${i + 1}`,
  display_name,
  cafe: `${display_name} Cafe`,
  withdrawn: false,
  phone: '+6738000000',
  email: 'x@example.com',
}));
const brewers = entries.map((e) => ({ entry_id: e.id, withdrawn_after_round: null }));
const event = {
  format: 'liga_seduh',
  name: 'Liga Night',
  city: 'BSB',
  venue: 'Hall',
  event_date: '2027-01-10',
};

const m = (id, round, position, type, brewerIds, counts, extra = {}) => ({
  id,
  round,
  position,
  type,
  brewerIds,
  counts,
  revoteCounts: {},
  confirmed: true,
  isFinal: false,
  ...extra,
});
// two rounds of two triads: Alya wins both, Bima 1st once, Citra 1st once
const regular = [
  m('a1', 1, 1, 'triad', ['e1', 'e2', 'e3'], { e1: 2, e2: 1 }),
  m('a2', 1, 2, 'triad', ['e4', 'e5', 'e6'], { e4: 2, e5: 1 }),
  m('b1', 2, 1, 'triad', ['e1', 'e4', 'e6'], { e1: 2, e6: 1 }),
  m('b2', 2, 2, 'triad', ['e2', 'e3', 'e5'], { e3: 2, e2: 1 }),
];
const finalOf = (counts, extra = {}) =>
  m('f', 3, 1, 'triad', ['e1', 'e4', 'e3'], counts, { isFinal: true, ...extra });
const data = (matches, extra = {}) => ({ matches, entries, brewers, ...extra });

describe('publishBlocker', () => {
  it('only a decided Final can be published', () => {
    expect(publishBlocker(data([]))).toBe('not_started');
    expect(publishBlocker(data(regular))).toBe('no_final');
    expect(publishBlocker(data([...regular, finalOf({}, { confirmed: false })]))).toBe(
      'final_pending',
    );
    expect(publishBlocker(data([...regular, finalOf({ e4: 5 })]))).toBeNull();
    expect(Object.keys(BLOCKER_WORDS)).toEqual(['not_started', 'no_final', 'final_pending']);
  });

  it('refuses to build a payload before the Final is decided', () => {
    expect(() => buildLigaPayload({ event, data: data(regular) })).toThrow(/no_final/);
  });
});

describe('buildLigaPayload', () => {
  // the Final: Dewi wins it outright (5-0-0) and the revote puts Citra 2nd, Alya 3rd
  const ready = data([...regular, finalOf({ e4: 5 }, { revoteCounts: { e3: 4, e1: 1 } })]);

  it('the Final decides 1st to 3rd, whatever the league table said', () => {
    const p = buildLigaPayload({ event, data: ready });
    expect(p.podium).toEqual([
      { rank: 1, name: 'Dewi', cafe: 'Dewi Cafe' },
      { rank: 2, name: 'Citra', cafe: 'Citra Cafe' },
      { rank: 3, name: 'Alya', cafe: 'Alya Cafe' },
    ]);
    expect(p).toMatchObject({
      format: 'liga_seduh',
      eventName: 'Liga Night',
      competitors: 6,
      rounds: 2,
    });
  });

  it('a podium-only publish carries no standings', () => {
    expect('standings' in buildLigaPayload({ event, data: ready, scope: 'podium' })).toBe(false);
    expect('standings' in buildLigaPayload({ event, data: ready, scope: 'whatever' })).toBe(false);
  });

  it('the full standings place everyone else by the league table after the finalists, with league points', () => {
    const p = buildLigaPayload({ event, data: ready, scope: 'full' });
    expect(p.standings.slice(0, 3).map((r) => [r.place, r.name])).toEqual([
      [1, 'Dewi'],
      [2, 'Citra'],
      [3, 'Alya'],
    ]);
    const rest = p.standings.slice(3);
    expect(rest.map((r) => r.name).sort()).toEqual(['Bima', 'Eko', 'Farah']);
    expect(rest.every((r) => r.place >= 4)).toBe(true);
    expect(p.standings.find((r) => r.name === 'Alya').points).toBe(6);
  });

  it('brewers level in the league share a place', () => {
    const p = buildLigaPayload({ event, data: ready, scope: 'full' });
    // after the three finalists: Bima 2 points, then Eko and Farah level on 1 point (no first places, 1 vote each)
    expect(p.standings.slice(3).map((r) => [r.name, r.place])).toEqual([
      ['Bima', 4],
      ['Eko', 5],
      ['Farah', 5],
    ]);
  });

  it('never publishes a vote count, a phone number or an email', () => {
    const text = JSON.stringify(buildLigaPayload({ event, data: ready, scope: 'full' }));
    expect(text).not.toMatch(/votes|counts|revote|phone|email|6738000000|example\.com/i);
  });

  it('carries exactly the agreed keys and no others, in both scopes', () => {
    const full = buildLigaPayload({ event, data: ready, scope: 'full' });
    expect(Object.keys(full.standings[0]).sort()).toEqual(['cafe', 'name', 'place', 'points']);
    expect(Object.keys(full.podium[0]).sort()).toEqual(['cafe', 'name', 'rank']);
    const podiumOnly = buildLigaPayload({ event, data: ready, scope: 'podium' });
    expect(Object.keys(podiumOnly.podium[0]).sort()).toEqual(['cafe', 'name', 'rank']);
    expect(podiumOnly.standings).toBeUndefined();
  });

  it('a finalist who withdrew afterwards stays on the podium and in the standings', () => {
    const podium = buildLigaPayload({ event, data: ready, scope: 'full' }).podium;
    const finalistId = entries.find((e) => e.display_name === podium[0].name).id;
    const withdrawn = data(ready.matches, {
      brewers: brewers.map((b) =>
        b.entry_id === finalistId ? { ...b, withdrawn_after_round: 2 } : b,
      ),
    });
    const p = buildLigaPayload({ event, data: withdrawn, scope: 'full' });
    expect(p.podium[0].name).toBe(podium[0].name);
    expect(p.standings.map((r) => r.name)).toContain(podium[0].name);
  });

  it('a brewer who withdrew is left out of the standings and counted, unless on the podium', () => {
    const withdrawn = data(ready.matches, {
      brewers: brewers.map((b) => (b.entry_id === 'e5' ? { ...b, withdrawn_after_round: 1 } : b)),
    });
    const p = buildLigaPayload({ event, data: withdrawn, scope: 'full' });
    expect(p.standings.map((r) => r.name)).not.toContain('Eko');
    expect(p.notListed).toBe(1);
  });
});
