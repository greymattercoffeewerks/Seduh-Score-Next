import { describe, it, expect } from 'vitest';
import { assembleLigaPayload } from './liveSession.js';

const entries = ['Alya', 'Bima', 'Citra', 'Dewi'].map((display_name, i) => ({
  id: `e${i + 1}`,
  display_name,
}));
const brewers = entries.map((e) => ({ entry_id: e.id, withdrawn_after_round: null }));
const event = { name: 'Liga Test', is_test: true };

const match = (id, round, position, type, brewerIds, counts, extra = {}) => ({
  id,
  round,
  position,
  type,
  brewerIds,
  counts,
  confirmed: Boolean(counts),
  ...extra,
});

const build = (matches, extra = {}) =>
  assembleLigaPayload({ event, entries, brewers, matches, judges: [], settlements: [], ...extra });

describe('assembleLigaPayload', () => {
  it('before any match it is the setup phase with the brewer count', () => {
    const p = build([]);
    expect(p).toMatchObject({ phase: 'setup', brewers: 4, eventName: 'Liga Test' });
    expect(p.table.every((r) => r.points === 0)).toBe(true);
  });

  it('shows places and points only for a CONFIRMED match, and never a vote count', () => {
    const p = build([
      match('m1', 1, 1, 'duo', ['e1', 'e2'], { e1: 2 }),
      match('m2', 1, 2, 'duo', ['e3', 'e4'], null, { counts: { e3: 2 }, confirmed: false }),
    ]);
    const done = p.nowPlaying.find((m) => m.id === 'm1');
    expect(done.places).toEqual([
      { name: 'Alya', place: 1, points: 3 },
      { name: 'Bima', place: 2, points: 1 },
    ]);
    const open = p.nowPlaying.find((m) => m.id === 'm2');
    // a COMPLETE tally that is not yet confirmed must not reach the room either
    expect(open.places).toBeNull();
    expect(open.decided).toBe(false);
    const text = JSON.stringify(p);
    expect(text).not.toMatch(/counts|revote|votes/i);
  });

  it('an absent brewer is named and the two who came are the match', () => {
    const p = build([
      match('m1', 1, 1, 'triad', ['e1', 'e2', 'e3'], { e1: 2, e2: 0 }, { absentId: 'e3' }),
    ]);
    const m = p.nowPlaying[0];
    expect(m.absent).toBe('Citra');
    expect(m.brewers).toEqual(['Alya', 'Bima']);
    expect(m.places.map((x) => x.name)).toEqual(['Alya', 'Bima']);
  });

  it('a walkover names the brewer who did not come', () => {
    const p = build([match('m1', 1, 1, 'walkover', ['e1', 'e2'], {})]);
    expect(p.nowPlaying[0]).toMatchObject({ kind: 'walkover', absent: 'Bima', decided: true });
  });

  it('the table is level at the cut until it is settled, then carries the method and who went through', () => {
    const matches = [
      match('m1', 1, 1, 'duo', ['e1', 'e2'], { e2: 2 }),
      match('m2', 1, 2, 'duo', ['e3', 'e4'], { e3: 2 }),
      match('m3', 2, 1, 'duo', ['e1', 'e3'], { e3: 2 }),
      match('m4', 2, 2, 'duo', ['e2', 'e4'], { e2: 2 }),
    ];
    const open = build(matches);
    expect(open.cut.settled).toBeNull();
    expect(open.cut.contested.sort()).toEqual(['Alya', 'Dewi']);
    expect(
      open.table
        .filter((r) => r.level)
        .map((r) => r.name)
        .sort(),
    ).toEqual(['Alya', 'Dewi']);
    const settled = build(matches, {
      settlements: [
        {
          method: 'coin_toss',
          tied_entry_ids: ['e1', 'e4'],
          through_entry_ids: ['e4'],
          places: 1,
        },
      ],
    });
    expect(settled.cut.settled).toEqual({ method: 'coin_toss', through: ['Dewi'] });
  });

  it('a decided Final names the champion with the runner-up and 3rd place', () => {
    const regular = [
      match('m1', 1, 1, 'triad', ['e1', 'e2', 'e3'], { e1: 2, e2: 1 }),
      match('m2', 2, 1, 'triad', ['e1', 'e2', 'e3'], { e1: 2, e3: 1 }),
    ];
    const fin = match(
      'f',
      3,
      1,
      'triad',
      ['e1', 'e2', 'e3'],
      { e2: 3, e1: 1, e3: 1 },
      {
        isFinal: true,
        revoteCounts: { e1: 3, e3: 2 },
      },
    );
    const p = build([...regular, fin], { judges: [{ name: 'Judge A' }, { name: 'Judge B' }] });
    expect(p.phase).toBe('complete');
    expect(p.champion).toEqual({ name: 'Bima', runnerUp: 'Alya', thirdPlace: 'Citra' });
    expect(p.final.judges).toEqual(['Judge A', 'Judge B']);
  });
});
