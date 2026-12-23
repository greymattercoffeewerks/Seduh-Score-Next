import { it, expect } from 'vitest';
import { reviewRows, allScorable } from './unitTotals.js';
import { SHEET_LIBRARY } from './sheetLibrary.js';

const strip = (sheet) =>
  Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== 'title'));
const config = {
  definitions: SHEET_LIBRARY.map(strip),
  role_map: {
    sensory: 'sample_sensory_v1',
    technical: 'sample_technical_v1',
    head: 'sample_head_v1',
  },
};
const subjects = [
  { key: 'left', label: 'Ada' },
  { key: 'right', label: 'Bo' },
];
const sens = (seat, subject_key, n) => ({
  seat,
  judge_name: 'S' + seat,
  role_key: 'sensory',
  subject_key,
  answers: { aroma: n, flavour: n, aftertaste: n },
});
const tech = (seat, subject_key, n, penalty = false) => ({
  seat,
  judge_name: 'T' + seat,
  role_key: 'technical',
  subject_key,
  answers: { workflow: n, cleanliness: n, penalty },
});

it('groups by the sheet each role maps to and totals each group on its own', () => {
  const sheets = [
    sens(2, 'left', 4),
    sens(3, 'left', 6),
    tech(6, 'left', 5),
    sens(2, 'right', 1),
    sens(3, 'right', 1),
    tech(6, 'right', 8, true),
  ];
  const rows = reviewRows(config, sheets, subjects);
  expect(rows.map((r) => r.label)).toEqual(['Ada', 'Bo']);
  const ada = rows[0].groups;
  expect(ada.map((g) => g.definitionKey)).toEqual(['sample_sensory_v1', 'sample_technical_v1']);
  expect(ada[0]).toMatchObject({ total: 30, maximum: 24 });
  expect(ada[0].roles).toEqual(['sensory']);
  expect(ada[0].judges.map((j) => j.total)).toEqual([12, 18]);
  expect(ada[1].total).toBe(10);
  expect(rows[1].groups[1].total).toBe(14); // 8 + 8 - 2 penalty
});

it('never adds totals of different sheets together', () => {
  const rows = reviewRows(config, [sens(2, 'left', 4), tech(6, 'left', 5)], [subjects[0]]);
  expect(rows[0]).not.toHaveProperty('total');
});

it('a sheet that cannot be scored blocks confirm', () => {
  const good = reviewRows(config, [sens(2, 'left', 4)], [subjects[0]]);
  expect(allScorable(good)).toBe(true);
  const bad = reviewRows(
    config,
    [{ ...sens(2, 'left', 4), answers: { aroma: 99 } }],
    [subjects[0]],
  );
  expect(allScorable(bad)).toBe(false);
  const unknownRole = reviewRows(
    config,
    [{ ...sens(2, 'left', 4), role_key: 'ghost' }],
    [subjects[0]],
  );
  expect(allScorable(unknownRole)).toBe(false);
  expect(allScorable(reviewRows(config, [], [subjects[0]]))).toBe(false);
});
