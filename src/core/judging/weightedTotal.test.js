import { it, expect } from 'vitest';
import { validateDefinition } from './sheetDefinition.js';
import { combinedTotal, weightedTotal, sheetMaximum } from './weightedTotal.js';
import { tech, clean, optionWeight, parityCases } from './weights.fixture.js';

for (const [index, [patch, code, path]] of parityCases.entries()) {
  it('matches definition diagnostics for weight case ' + (index + 1), () => {
    expect(validateDefinition({ ...tech, ...patch })).toEqual({
      ok: !code,
      problems: code ? [{ code, path }] : [],
    });
  });
}
it('reports each bad option before section errors at one-based paths', () => {
  expect(
    validateDefinition({
      ...tech,
      lines: [{ ...optionWeight(0), options: [{ weight: 0 }, { weight: null }] }],
      sections: [{ weight: -1 }],
    }).problems,
  ).toEqual([
    { code: 'weight_invalid', path: 'lines.1' },
    { code: 'weight_invalid', path: 'lines.1' },
    { code: 'weight_invalid', path: 'sections.1' },
    { code: 'section_line_unknown', path: 'sections.1' },
  ]);
});
const simple = { ...tech, lines: [{ ...clean, weight: 2 }] };
it('doubles six points, leaving the raw scale unchanged', () => {
  expect(weightedTotal(simple, { clean: 6 })).toBe(12);
  expect(weightedTotal(simple, { clean: 11 })).toBeNull();
  expect(sheetMaximum(simple)).toBe(10);
  expect(sheetMaximum({ ...simple, max_basis: 'raw' })).toBe(10);
  expect(sheetMaximum({ ...simple, max_basis: 'weighted' })).toBe(20);
});
it('weights the chosen option and section, leaving an ungrouped penalty outside the section', () => {
  const def = {
    ...tech,
    weight: 1.25,
    lines: [{ ...clean, weight: 2 }, optionWeight(0.5), ...tech.lines.slice(2)],
    sections: [{ line_keys: ['clean', 'grade'], weight: 0.5 }],
  };
  expect(weightedTotal(def, { clean: 6, grade: 'a', late: true })).toBe(
    ((12 + 1.5) * 0.5 - 2) * 1.25,
  );
  expect(weightedTotal(tech, { clean: 6, grade: 'a', late: true, comment: 'OK' })).toBe(7);
  expect(weightedTotal({ ...simple, lines: [{ ...clean, required: false }] }, {})).toBe(0);
});
it('rounds positive and negative ties away from zero only at the end', () => {
  const def = { ...tech, lines: [{ ...clean, min: -5, weight: 2.345 }], rounding: 2 };
  expect(weightedTotal(def, { clean: 1 })).toBe(2.35);
  expect(weightedTotal(def, { clean: -1 })).toBe(-2.35);
  expect(weightedTotal({ ...def, cups: 2 }, { 1: { clean: 1 }, 2: { clean: 1 } })).toBe(4.69);
  expect(weightedTotal({ ...def, rounding: 0, weight: 0.5 }, { clean: 1 })).toBe(1);
  expect(
    weightedTotal(
      { ...simple, weight: 0.0001, lines: [{ ...clean, weight: 0.0001 }] },
      { clean: 1 },
    ),
  ).toBe(1e-8);
});
it('applies role weights only to mixed roles before rounding', () => {
  const def = {
    ...tech,
    lines: [{ ...clean, weight: 0.335 }],
    role_weights: { technical: 2, head: 0.5 },
    rounding: 2,
  };
  const seat = { role: 'technical', answers: { clean: 1 } };
  expect(weightedTotal(def, seat.answers)).toBe(0.34);
  expect(combinedTotal(def, [seat, seat])).toBe(0.67);
  expect(combinedTotal(def, [seat, { ...seat, role: 'head' }])).toBe(0.84);
  expect(combinedTotal(def, [{ ...seat, role: 'unknown' }])).toBeNull();
  expect(combinedTotal(def, [{ ...seat, answers: {} }])).toBeNull();
});
