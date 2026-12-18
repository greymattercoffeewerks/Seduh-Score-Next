// Plain data shared by the definition and answer checks. Paths always include the cup.
export const parity = [
  {
    definition: {
      key: 'notes',
      version: 1,
      roles: ['judge'],
      lines: [{ kind: 'note', key: 'text', label: 'Notes', max_length: 2 }],
    },
    cases: [
      { answers: { text: '☕🙂' }, problems: [] },
      { answers: { text: '🙂🙂' }, problems: [] },
      { answers: { text: '' }, problems: [] },
      { answers: { text: null }, problems: [{ code: 'line_missing', path: '1.text' }] },
      { answers: { text: '🙂🙂a' }, problems: [{ code: 'note_invalid', path: '1.text' }] },
    ],
  },
  {
    definition: {
      key: 'simple',
      version: 1,
      roles: ['judge'],
      lines: [{ kind: 'points', key: 'score', label: 'Score', min: 0, max: 10, step: 1 }],
    },
    cases: [
      { answers: { score: '' }, problems: [{ code: 'points_invalid', path: '1.score' }] },
      { answers: { score: 0, other: 2 }, problems: [{ code: 'line_unknown', path: '1.other' }] },
    ],
  },
  {
    definition: {
      key: 'mixed',
      version: 1,
      roles: ['judge'],
      lines: [
        { kind: 'points', key: 'score', label: 'Score', min: 1, max: 9, step: 2 },
        {
          kind: 'choice',
          key: 'pick',
          label: 'Pick',
          options: [
            { key: 'x', points: 1 },
            { key: 'y', points: 2 },
          ],
        },
        { kind: 'flag', key: 'fault', label: 'Fault', points_if_yes: -1, required: false },
      ],
    },
    cases: [
      {
        answers: { score: '', pick: '', fault: '' },
        problems: [
          { code: 'points_invalid', path: '1.score' },
          { code: 'choice_invalid', path: '1.pick' },
          { code: 'flag_invalid', path: '1.fault' },
        ],
      },
      { answers: { score: 1, pick: 'x' }, problems: [] },
    ],
  },
  {
    definition: {
      key: 'bad',
      version: 1,
      roles: ['judge'],
      lines: [
        { kind: 'note', key: 'n', label: 'Note', max_length: 5 },
        { kind: 'flag', key: 'n', label: 'Flag', points_if_yes: 1 },
      ],
    },
    problems: [{ code: 'line_key_duplicate', path: 'lines.2' }],
    cases: [],
  },
];
