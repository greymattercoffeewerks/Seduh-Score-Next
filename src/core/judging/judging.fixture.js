export const points = { kind: 'points', key: 'body', label: 'Body', min: 1, max: 7, step: 2 };
export const choice = {
  kind: 'choice',
  key: 'finish',
  label: 'Finish',
  options: [
    { key: 'a', label: 'Short', points: 1 },
    { key: 'b', label: 'Long', points: 3 },
  ],
};
export const flag = { kind: 'flag', key: 'fault', label: 'Fault?', points_if_yes: -2 };
export const note = { kind: 'note', key: 'comment', label: 'Comment', max_length: 5 };
export const def = {
  key: 'sample',
  version: 1,
  roles: ['judge'],
  lines: [points, choice, flag, note],
};
export const answers = { body: 5, finish: 'b', fault: false, comment: '12345' };
