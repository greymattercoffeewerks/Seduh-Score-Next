import { parity } from './parity.fixture.js';
import { it, expect } from 'vitest';
import { validateAnswers, rawTotal } from './sheetAnswers.js';
import { def, points, note, answers } from './judging.fixture.js';

it('adds choice points, subtracts only a yes flag and ignores numeric notes', () => {
  expect(validateAnswers(def, answers)).toEqual({ ok: true, problems: [] });
  expect(rawTotal(def, answers)).toBe(8);
  expect(rawTotal(def, { ...answers, fault: true })).toBe(6);
  expect(rawTotal(def, { ...answers, body: 1, finish: 'a', fault: true })).toBe(0);
  expect(rawTotal(def, { ...answers, body: 7 })).toBe(10);
});
it.each([
  { body: 0 },
  { body: 2 },
  { body: 9 },
  { body: 3.5 },
  { body: '3' },
  { finish: 'c' },
  { fault: 0 },
  { fault: 'false' },
  { comment: 4 },
  { comment: '123456' },
  { extra: 1 },
])('refuses %j and provides no total', (patch) => {
  const input = { ...answers, ...patch };
  expect(validateAnswers(def, input).ok).toBe(false);
  expect(rawTotal(def, input)).toBeNull();
});
it('requires each line by default and checks optional values when supplied', () => {
  for (const { key } of def.lines) {
    const input = { ...answers };
    delete input[key];
    expect(validateAnswers(def, input).problems).toEqual([
      { code: 'line_missing', path: '1.' + key },
    ]);
  }
  const optional = { ...def, lines: [{ ...note, required: false }] };
  expect(rawTotal(optional, {})).toBe(0);
  expect(rawTotal(optional, { comment: '123456' })).toBeNull();
});
it('validates each numbered cup independently and derives totals anew', () => {
  const two = { ...def, cups: 2 };
  const input = { 1: answers, 2: { ...answers, fault: true } };
  expect(rawTotal(two, input)).toBe(14);
  input[2].body = 3;
  expect(rawTotal(two, input)).toBe(12);
  input[2].body = 2;
  expect(validateAnswers(two, input).problems).toEqual([
    { code: 'points_invalid', path: '2.body' },
  ]);
  for (const bad of [
    null,
    answers,
    { 1: answers },
    { 1: answers, 3: answers },
    { 1: answers, 2: answers, 3: answers },
  ])
    expect(rawTotal(two, bad)).toBeNull();
});
it('keeps whole zero-based sheets compatible and rejects weighted totals', () => {
  const simple = { ...def, lines: [{ ...points, min: 0, step: 1 }] };
  expect(rawTotal(simple, { body: 0 })).toBe(0);
  expect(rawTotal(simple, { body: 8 })).toBeNull();
  expect(rawTotal({ ...simple, weight: 2 }, { body: 3 })).toBeNull();
});
for (const { definition, cases } of parity)
  for (const { answers, problems } of cases) {
    it('matches SQL for ' + definition.key + ' ' + JSON.stringify(answers), () => {
      expect(validateAnswers(definition, answers)).toEqual({ ok: !problems.length, problems });
    });
  }
it('returns only the cups error for missing cup keys in either branch', () => {
  for (const lines of [def.lines, [{ ...points, min: 0, step: 1 }]])
    expect(validateAnswers({ ...def, cups: 2, lines }, { 1: {}, 3: {} }).problems).toEqual([
      { code: 'cups', path: '' },
    ]);
});
