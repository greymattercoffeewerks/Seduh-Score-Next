import { describe, it, expect } from 'vitest';
import {
  BROUGHT_MAX,
  broughtKey,
  broughtLine,
  broughtOf,
  cleanBrought,
  limitHint,
  summariseBrought,
} from './brought.js';

const match = (id, counts, extra = {}) => ({
  id,
  round: 1,
  position: 1,
  type: 'triad',
  brewerIds: ['a', 'b', 'c'],
  counts,
  revoteCounts: {},
  judgeVote: null,
  confirmed: true,
  isFinal: false,
  devices: {},
  filters: {},
  ...extra,
});

describe('cleanBrought', () => {
  it('trims, collapses inner spaces and turns blank into null', () => {
    expect(cleanBrought('  V60   02 ')).toBe('V60 02');
    expect(cleanBrought('   ')).toBeNull();
    expect(cleanBrought(null)).toBeNull();
  });
  it('cuts to the stored limit without leaving a trailing space', () => {
    const out = cleanBrought(`${'x'.repeat(BROUGHT_MAX - 1)} yyyy`);
    expect(out).toBe('x'.repeat(BROUGHT_MAX - 1));
  });
  it('accepts anything: it is not checked against the suggestions', () => {
    expect(cleanBrought('Grandma’s tin kettle')).toBe('Grandma’s tin kettle');
  });
});

describe('limitHint', () => {
  it('says nothing until the end is near, then counts, then names the limit', () => {
    expect(limitHint(0)).toBe('');
    expect(limitHint(29)).toBe('');
    expect(limitHint(30)).toBe('30 of 40');
    expect(limitHint(39)).toBe('39 of 40');
    expect(limitHint(40)).toBe('40 of 40: that is the limit');
  });
});

describe('broughtKey and broughtLine', () => {
  it('treats case and spacing as the same note', () => {
    expect(broughtKey(' v60 ')).toBe(broughtKey('V60'));
    expect(broughtKey('V60')).not.toBe(broughtKey('V70'));
  });
  it('joins what is there', () => {
    expect(broughtLine({ brewer: 'UFO', filter: 'Abaca' })).toBe('UFO · Abaca');
    expect(broughtLine({ brewer: null, filter: 'Abaca' })).toBe('Abaca');
    expect(broughtLine({ brewer: null, filter: null })).toBeNull();
    expect(broughtLine(undefined)).toBeNull();
  });
});

describe('broughtOf', () => {
  it('lists only brewers with a note, cleaned', () => {
    const m = match('m1', {}, { devices: { a: ' UFO ', b: '' }, filters: { b: 'Abaca' } });
    expect(broughtOf(m)).toEqual({
      a: { brewer: 'UFO', filter: null },
      b: { brewer: null, filter: 'Abaca' },
    });
  });
});

describe('summariseBrought', () => {
  it('counts a brewer type over the matches it was brought to, and never changes a point', () => {
    const m1 = match('m1', { a: 2, b: 1 }, { devices: { a: 'UFO', b: 'V60', c: 'v60' } });
    const m2 = match('m2', { b: 2, c: 1 }, { devices: { a: 'UFO', b: 'V60' } });
    const sum = summariseBrought([m1, m2]);
    const v60 = sum.brewers.find((g) => g.label === 'V60');
    const ufo = sum.brewers.find((g) => g.label === 'UFO');
    expect(v60.played).toBe(3);
    expect(ufo.played).toBe(2);
    expect(ufo.wins).toBe(1);
    expect(sum.seats).toBe(6);
    expect(sum.noted).toBe(5);
  });
  it('leaves out unconfirmed matches, rests and the Final', () => {
    const open = match('m1', { a: 2, b: 1 }, { confirmed: false, devices: { a: 'UFO' } });
    const fin = match('m2', { a: 3, b: 2 }, { isFinal: true, devices: { a: 'UFO' } });
    const rest = match('m3', {}, { type: 'rest', brewerIds: ['a'], devices: { a: 'UFO' } });
    expect(summariseBrought([open, fin, rest])).toEqual({
      brewers: [],
      filters: [],
      noted: 0,
      seats: 0,
    });
  });
  it('groups filters on their own', () => {
    const m = match('m1', { a: 2, b: 1 }, { filters: { a: 'Abaca', b: 'abaca', c: 'Paper' } });
    const sum = summariseBrought([m]);
    expect(sum.filters.map((g) => [g.label, g.played])).toEqual([
      ['Abaca', 2],
      ['Paper', 1],
    ]);
    expect(sum.brewers).toEqual([]);
  });
});
