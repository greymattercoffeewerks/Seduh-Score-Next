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
      sections: [{ weight: 1 }],
      lines: [{ ...note, key: 'a'.repeat(40), max_length: 500, weight: 1, required: false }],
    }).ok,
  ).toBe(true);
});
it.each([
  ['weight', { weight: 2 }],
  ['sections.0.weight', { sections: [{ weight: 2 }] }],
  ['lines.0.weight', { lines: [{ ...points, weight: 2 }] }],
  ['weight', { weight: null }],
  ['weight', { weight: 0 }],
])('rejects unsupported %s', (path, patch) => {
  expect(check({ ...def, ...patch })).toEqual({
    ok: false,
    problems: [{ code: 'weight_unsupported', path }],
  });
});
it('reports malformed definitions without throwing', () => {
  for (const value of [
    null,
    false,
    1,
    [],
    {},
    'bad',
    { ...def, lines: [null, {}, false, { ...choice, options: [null, 1] }] },
    { ...def, sections: [null] },
    { ...def, roles: [{}] },
  ]) {
    const result = check(value);
    expect(result.ok).toBe(false);
    expect(result.problems[0]).toEqual({ code: expect.any(String), path: expect.any(String) });
  }
});
it.each([
  { key: ' ' },
  { version: 0 },
  { version: 1.5 },
  { cups: 0 },
  { cups: 4 },
  { cups: 1.5 },
  { roles: [] },
  { roles: [''] },
  { lines: [] },
  { lines: [points, points] },
])('rejects invalid structure %j', (patch) => expect(check({ ...def, ...patch }).ok).toBe(false));
it.each([
  { ...points, key: '' },
  { ...points, key: 'a'.repeat(41) },
  { ...points, label: '' },
  { ...points, required: 1 },
  { ...points, kind: 'other' },
  { ...points, min: 1.5 },
  { ...points, max: 1 },
  { ...points, max: 2.5 },
  { ...points, step: 0 },
  { ...points, step: 1.5 },
  { ...choice, options: choice.options.slice(1) },
  { ...choice, options: [choice.options[0], choice.options[0]] },
  { ...choice, options: [choice.options[0], { key: 'x', label: 'X' }] },
  { ...flag, points_if_yes: -0.5 },
  { ...note, max_length: 0 },
  { ...note, max_length: 501 },
])('rejects invalid line %j', (line) => expect(check({ ...def, lines: [line] }).ok).toBe(false));
