import { it, expect } from 'vitest';
import { normalisePlacings } from './placings.js';

const row = { name: ' Jo ', place: 1 };
it('keeps entered places, gaps and input order within ties without mutating input', () => {
  const rows = Object.freeze([
    { name: 'D', place: 4 },
    { name: 'Z', place: 2 },
    row,
    { name: 'A', place: '2' },
  ]);
  const result = normalisePlacings(rows);
  expect(result.ok).toBe(true);
  expect(result.placings.map((p) => [p.place, p.name])).toEqual([
    [1, 'Jo'],
    [2, 'Z'],
    [2, 'A'],
    [4, 'D'],
  ]);
  expect(result.placings[0]).toEqual({ place: 1, name: 'Jo', team: '', country: '' });
  expect(row.name).toBe(' Jo ');
});
it('strips direction controls and normalises all text including codes and numeric input', () => {
  const controls = '\u061c\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069';
  const result = normalisePlacings([
    {
      place: ' 9' + controls + '99 ',
      name: ' A' + controls + ' B ',
      team: controls + ' Cafe ',
      country: ' b' + controls + 'n ',
    },
  ]);
  expect(result).toEqual({
    ok: true,
    problems: [],
    placings: [{ place: 999, name: 'A B', team: 'Cafe', country: 'BN' }],
  });
});
it('accepts 120 code points per name and team', () => {
  const text = '🙂'.repeat(120);
  expect(normalisePlacings([{ ...row, name: text, team: text }]).ok).toBe(true);
});
it.each([
  [{ name: ' \u202e ' }, 'name_required'],
  [{ name: null }, 'name_required'],
  [{ name: 'X'.repeat(121) }, 'name_too_long'],
  [{ team: 'X'.repeat(121) }, 'team_too_long'],
  ...[null, 0, -1, '', 1.2, 1000, '0x1', '1e2', true, '=1'].map((place) => [
    { place },
    'place_invalid',
  ]),
  ...['XX', 'BRN', 'B', 'B1', 42].map((country) => [{ country }, 'country_invalid']),
])('rejects %j on the original input row', (bad, code) => {
  expect(
    normalisePlacings([
      { ...row, place: 4 },
      { ...row, ...bad },
    ]),
  ).toEqual({ ok: false, placings: [], problems: [{ code, row: 2 }] });
});
it('accepts from one to 64 rows and refuses to truncate', () => {
  const make = (n) => normalisePlacings(Array(n).fill(row));
  expect(make(0).problems).toEqual([{ code: 'too_few', row: 0 }]);
  expect(make(1).ok).toBe(true);
  expect(make(64).placings).toHaveLength(64);
  expect(make(65)).toEqual({ ok: false, placings: [], problems: [{ code: 'too_many', row: 0 }] });
});
