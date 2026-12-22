import { parity } from './parity.fixture.js';
import { it, expect } from 'vitest';
import { validateDefinition as check } from './sheetDefinition.js';
import { def, points, choice, flag, note } from './judging.fixture.js';

it('accepts all kinds, default cups, boundary lengths and unit weights', () => {
  expect(check(def)).toEqual({ ok: true, problems: [] });
  expect(
    check({
      ...def,
      cups: 3,
      weight: 1,
      sections: [{ weight: 1, line_keys: ['a'.repeat(40)] }],
      lines: [{ ...note, key: 'a'.repeat(40), max_length: 500, weight: 1, required: false }],
    }).ok,
  ).toBe(true);
});
it.each([
  ['weight', { weight: 1000.5 }],
  ['sections.1', { sections: [{ weight: -1, line_keys: ['body'] }] }],
  ['lines.1', { lines: [{ ...points, weight: 0 }] }],
  ['weight', { weight: null }],
  ['weight', { weight: 0 }],
])('rejects invalid %s', (path, patch) => {
  expect(check({ ...def, ...patch })).toEqual({
    ok: false,
    problems: [{ code: 'weight_invalid', path }],
  });
});
for (const { definition, problems = [] } of parity)
  it('matches SQL definition ' + definition.key, () =>
    expect(check(definition)).toEqual({ ok: !problems.length, problems }),
  );
it('returns exact codes for malformed definitions', () => {
  for (const bad of [null, false, 1, [], 'bad'])
    expect(check(bad).problems).toEqual([{ code: 'definition_invalid', path: '' }]);
  expect(check({}).problems.map((p) => p.code)).toEqual([
    'key_invalid',
    'version_invalid',
    'roles_invalid',
    'lines_invalid',
  ]);
});
const options = (n) => Array.from({ length: n }, (_, i) => ({ key: String(i), points: i }));
const lines = (n) => options(n).map(({ key }) => ({ ...note, key }));
const long = '🙂'.repeat(41);
it('uses code points, allows whitespace and does not require option labels', () => {
  expect(
    check({
      ...def,
      key: ' ',
      roles: [' ', ' '],
      lines: [{ ...choice, key: '🙂'.repeat(40), label: '🙂'.repeat(120), options: options(20) }],
    }).problems,
  ).toEqual([]);
  expect(check({ ...def, lines: lines(60) }).problems).toEqual([]);
  expect(check({ ...def, sections: [{ line_keys: ['body'] }] }).problems).toEqual([]);
});
it.each([
  ['key_invalid', { key: '' }],
  ['key_invalid', { key: long }],
  ['version_invalid', { version: 0 }],
  ['version_invalid', { version: 1.5 }],
  ...[0, 4, 1.5].map((cups) => ['cups_invalid', { cups }]),
  ...[[], [''], [long], [{}]].map((roles) => ['roles_invalid', { roles }]),
  ['lines_invalid', { lines: [] }],
  ['lines_invalid', { lines: lines(61) }],
  ['section_line_unknown', { sections: [{ line_keys: ['missing'] }] }],
])('reports %s for invalid structure', (code, patch) =>
  expect(check({ ...def, ...patch }).problems.map((p) => p.code)).toEqual([code]),
);
it.each([
  ['line_invalid', null],
  ['line_key_invalid', { ...points, key: '' }],
  ['line_key_invalid', { ...points, key: long }],
  ['line_label_invalid', { ...points, label: '' }],
  ['line_label_invalid', { ...points, label: 'x'.repeat(121) }],
  ['line_required_invalid', { ...points, required: 1 }],
  ['line_kind_invalid', { ...points, kind: 'bad' }],
  ...[{ min: 1.5 }, { max: 1 }, { max: 2.5 }, { step: 0 }, { step: 1.5 }].map((p) => [
    'points_range_invalid',
    { ...points, ...p },
  ]),
  ...[1, 21].map((n) => ['choice_options_invalid', { ...choice, options: options(n) }]),
  ...[null, choice.options[0], { key: long, points: 1 }, { key: 'x' }].map((o) => [
    'choice_option_invalid',
    { ...choice, options: [choice.options[0], o] },
  ]),
  [
    'weight_invalid',
    { ...choice, options: [choice.options[0], { ...choice.options[1], weight: -2 }] },
  ],
  ['flag_points_invalid', { ...flag, points_if_yes: -0.5 }],
  ...[0, 501].map((max_length) => ['note_length_invalid', { ...note, max_length }]),
])('reports %s at the one-based line', (code, line) =>
  expect(check({ ...def, lines: [line] }).problems).toEqual([{ code, path: 'lines.1' }]),
);
