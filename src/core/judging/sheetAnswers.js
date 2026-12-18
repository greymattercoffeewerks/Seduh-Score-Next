import { judgeTotal, validateSheet } from '../scoresheet.js';
import { validateDefinition } from './sheetDefinition.js';

const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const pathFor = (cup, key) => (cup ? cup + '.' + key : key);
function accepts(line, value) {
  switch (line.kind) {
    case 'points':
      return (
        Number.isSafeInteger(value) &&
        value >= line.min &&
        value <= line.max &&
        (value - line.min) % line.step === 0
      );
    case 'choice':
      return line.options.some((option) => option.key === value);
    case 'flag':
      return typeof value === 'boolean';
    case 'note':
      return typeof value === 'string' && value.length <= line.max_length;
  }
}
export function validateAnswers(def, answers) {
  const definition = validateDefinition(def);
  if (!definition.ok) return definition;
  const cups = def.cups ?? 1;
  if (!record(answers)) return { ok: false, problems: [{ code: 'sheet_invalid', path: '' }] };
  const sheet = cups === 1 ? { 1: answers } : answers;
  // Delegate the original complete, zero-based points sheets unchanged.
  if (
    def.lines.every(
      (l) => l.kind === 'points' && l.min === 0 && l.step === 1 && l.required !== false,
    )
  ) {
    const result = validateSheet(sheet, { lines: def.lines, cups });
    return {
      ok: result.ok,
      problems: result.problems.map(({ code, cup, line }) => ({
        code,
        path: [cups > 1 ? cup : null, line].filter(Boolean).join('.'),
      })),
    };
  }
  const problems = [];
  const known = new Set(def.lines.map((l) => l.key));
  if (Object.keys(sheet).length !== cups) problems.push({ code: 'cups', path: '' });
  for (let i = 1; i <= cups; i++) {
    const cup = Object.hasOwn(sheet, i) ? sheet[i] : null;
    if (!record(cup)) {
      problems.push({ code: 'cup_invalid', path: String(i) });
      continue;
    }
    const path = (key) => pathFor(cups > 1 ? i : null, key);
    for (const key of Object.keys(cup))
      if (!known.has(key)) problems.push({ code: 'line_unknown', path: path(key) });
    for (const line of def.lines) {
      const value = Object.hasOwn(cup, line.key) ? cup[line.key] : undefined;
      if (value == null || value === '') {
        if (line.required !== false) problems.push({ code: 'line_missing', path: path(line.key) });
      } else if (!accepts(line, value))
        problems.push({ code: line.kind + '_invalid', path: path(line.key) });
    }
  }
  return { ok: !problems.length, problems };
}

// Convert one answer to its contribution here. Only unit weights are accepted.
function contribution(line, value) {
  if (value == null || value === '') return 0;
  switch (line.kind) {
    case 'points':
      return value;
    case 'choice':
      return line.options.find((o) => o.key === value).points;
    case 'flag':
      return value ? line.points_if_yes : 0;
    case 'note':
      return 0;
  }
}
export function rawTotal(def, answers) {
  if (!validateAnswers(def, answers).ok) return null;
  const cups = def.cups > 1 ? Object.values(answers) : [answers];
  return judgeTotal(
    cups.map((cup) =>
      def.lines.map((line) =>
        contribution(line, Object.hasOwn(cup, line.key) ? cup[line.key] : undefined),
      ),
    ),
  );
}
