import { contribution, validateAnswers } from './sheetAnswers.js';
import { validateDefinition } from './sheetDefinition.js';

// Points are integers. Keep four exact decimal places per multiplier, including
// unit factors, through option, line, section, sheet and role.
const unit = 10000n;
const factor = (weight = 1) => BigInt(Math.round(weight * 10000));
function finish(value, places = 20) {
  const divisor = 10n ** BigInt(20 - places);
  // Round the magnitude half up, so negative ties round away from zero.
  const rounded = ((value < 0n ? -value : value) + divisor / 2n) / divisor;
  return Number((value < 0n ? '-' : '') + rounded + 'e-' + places);
}
function score(def, cups, roleWeight) {
  const sections = new Map();
  for (const section of def.sections ?? [])
    for (const key of section.line_keys) sections.set(key, factor(section.weight));
  let total = 0n;
  for (const cup of cups)
    for (const line of def.lines) {
      const value = Object.hasOwn(cup, line.key) ? cup[line.key] : undefined;
      const option = line.kind === 'choice' ? line.options.find((o) => o.key === value) : null;
      total +=
        BigInt(contribution(line, value)) *
        factor(option?.weight) *
        factor(line.weight) *
        (sections.get(line.key) ?? unit);
    }
  return total * factor(def.weight) * factor(roleWeight);
}
function cupsFor(def, answers) {
  return def.cups > 1 ? Object.values(answers) : [answers];
}

export function weightedTotal(def, answers) {
  if (!validateAnswers(def, answers).ok) return null;
  return finish(score(def, cupsFor(def, answers)), def.rounding);
}

// Sum unrounded sheets. A single role never gets a role multiplier.
export function combinedTotal(def, sheets) {
  if (!Array.isArray(sheets) || !sheets.length) return null;
  const mixed = new Set(sheets.map((sheet) => sheet.role)).size > 1;
  let total = 0n;
  for (const { role, answers } of sheets) {
    if (!validateAnswers(def, answers).ok || !def.roles.includes(role)) return null;
    const weight =
      mixed && Object.hasOwn(def.role_weights ?? {}, role) ? def.role_weights[role] : 1;
    total += score(def, cupsFor(def, answers), weight);
  }
  return finish(total, def.rounding);
}

// The maximum describes the sheet. Raw answer validation always uses the line scale.
export function sheetMaximum(def) {
  if (!validateDefinition(def).ok) return null;
  const weighted = def.max_basis === 'weighted';
  const best = Object.create(null);
  for (const line of def.lines) {
    let answer;
    switch (line.kind) {
      case 'points':
        answer = line.max;
        break;
      case 'choice': {
        const value = (o) => BigInt(o.points) * factor(weighted ? o.weight : 1);
        answer = line.options.reduce((a, b) => (value(a) >= value(b) ? a : b)).key;
        break;
      }
      case 'flag':
        answer = line.points_if_yes > 0;
        break;
      case 'note':
        answer = '';
        break;
    }
    if (line.required === false && contribution(line, answer) < 0) continue;
    best[line.key] = answer;
  }
  const cups = def.cups ?? 1;
  if (weighted) return finish(score(def, Array(cups).fill(best)), def.rounding);
  return (
    cups *
    def.lines.reduce(
      (sum, line) =>
        sum + contribution(line, Object.hasOwn(best, line.key) ? best[line.key] : undefined),
      0,
    )
  );
}
