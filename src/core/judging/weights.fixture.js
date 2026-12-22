// Technical sheet and expected definition diagnostics from database test 118.
export const clean = {
  key: 'clean',
  label: 'Cleanliness',
  kind: 'points',
  min: 0,
  max: 10,
  step: 1,
};
export const grade = {
  key: 'grade',
  label: 'Grade',
  kind: 'choice',
  options: [
    { key: 'a', label: 'A', points: 3 },
    { key: 'b', label: 'B', points: 1 },
  ],
};
export const tech = {
  key: 'tech_v1',
  version: 1,
  cups: 1,
  roles: ['technical', 'head'],
  lines: [
    clean,
    grade,
    { key: 'late', label: 'Late', kind: 'flag', points_if_yes: -2 },
    { key: 'comment', label: 'Comment', kind: 'note', max_length: 20, required: false },
  ],
};
export const optionWeight = (weight) => ({
  ...grade,
  options: [{ ...grade.options[0], weight }, grade.options[1]],
});
const withLine = (line) => [line, ...tech.lines.slice(1)];
const withGrade = (line) => [clean, line, ...tech.lines.slice(2)];
const section = { line_keys: ['clean'] };
export const parityCases = [
  ...[2, 1.25, 1000, 0.0001].map((weight) => [{ weight }]),
  [{ lines: withGrade(optionWeight(2)) }],
  [{ lines: withLine({ ...clean, weight: 0.5 }) }],
  ...[0, -1, 1000.5, '2', null, 1.00001, true].map((weight) => [
    { weight },
    'weight_invalid',
    'weight',
  ]),
  [{ lines: withLine({ ...clean, weight: 0 }) }, 'weight_invalid', 'lines.1'],
  [{ lines: withGrade(optionWeight(-2)) }, 'weight_invalid', 'lines.2'],
  [{ role_weights: { technical: 2, head: 0.5 } }],
  [{ role_weights: { ghost: 2 } }, 'weight_invalid', 'role_weights'],
  [{ role_weights: { technical: 0 } }, 'weight_invalid', 'role_weights'],
  [{ max_basis: 'weighted', rounding: 2 }],
  [{ max_basis: 'both' }, 'max_basis_invalid', 'max_basis'],
  ...[5, 1.5, -1, null, '2'].map((rounding) => [{ rounding }, 'rounding_invalid', 'rounding']),
  [{ sections: [{ key: 'sensory', weight: 2, line_keys: ['clean', 'grade'] }] }],
  ...[{ line_keys: ['ghost'] }, { weight: 2 }, { lines: ['clean'] }, { line_keys: [] }].map(
    (section) => [{ sections: [section] }, 'section_line_unknown', 'sections.1'],
  ),
  [{ sections: [{ ...section, weight: 0 }] }, 'weight_invalid', 'sections.1'],
  [{ sections: [{ line_keys: ['clean', 'clean'] }] }, 'section_line_duplicate', 'sections.1'],
  [
    { sections: [section, { line_keys: ['clean', 'grade'] }] },
    'section_line_duplicate',
    'sections.2',
  ],
  [{ sections: 'all' }, 'sections_invalid', 'sections'],
  [{ sections: [null] }, 'sections_invalid', 'sections.1'],
  [{ sections: Array(31).fill(section) }, 'sections_invalid', 'sections'],
];
