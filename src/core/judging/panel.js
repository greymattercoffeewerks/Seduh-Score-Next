import { validateDefinition } from './sheetDefinition.js';

export function validatePanel(panel) {
  const problems = [];
  const seats = panel?.seats;
  if (!Array.isArray(seats) || seats.length < 1 || seats.length > 9)
    return { ok: false, problems: [{ code: 'seat_count', path: 'seats' }] };
  const seen = new Set();
  let head = false;
  for (const [i, row] of seats.entries()) {
    const { seat, role, name } = row ?? {};
    const issue = (code, field) => problems.push({ code, path: 'seats.' + i + '.' + field });
    if (!Number.isInteger(seat) || seat < 1 || seat > 9) issue('seat_invalid', 'seat');
    else if (seen.has(seat)) issue('seat_duplicate', 'seat');
    seen.add(seat);
    if (typeof role !== 'string' || !role.length || [...role].length > 40)
      issue('role_invalid', 'role');
    // The database permits one special role, head, with at most one active seat.
    if (role === 'head') {
      if (head) issue('head_duplicate', 'role');
      head = true;
    }
    const trimmed = typeof name === 'string' ? name.replace(/^ +| +$/g, '') : '';
    if (!trimmed || [...trimmed].length > 80) issue('name_invalid', 'name');
  }
  return { ok: !problems.length, problems };
}

// Each submission supplies {seat, subjectKeys} for currently submitted sheets.
// A seat counts once, only after it covers every subject in the open unit.
export function seatProgress(panel, submissions, subjects) {
  const required = subjects.map((subject) => (typeof subject === 'string' ? subject : subject.key));
  const bySeat = new Map();
  for (const { seat, subjectKeys } of submissions) {
    if (!bySeat.has(seat)) bySeat.set(seat, new Set());
    for (const key of subjectKeys) bySeat.get(seat).add(key);
  }
  const total = panel.seats.length;
  const missing = panel.seats
    .map((row) => row.seat)
    .filter((seat) => !required.length || !required.every((key) => bySeat.get(seat)?.has(key)));
  return { done: total - missing.length, total, complete: total > 0 && !missing.length, missing };
}

export function sheetForRole(defs, roleMap, role) {
  if (!roleMap || !Object.hasOwn(roleMap, role)) return null;
  const matches = defs.filter((def) => def?.key === roleMap[role]);
  return matches.length === 1 && Array.isArray(matches[0].roles) && matches[0].roles.includes(role)
    ? matches[0]
    : null;
}

export function validateRoleMap(defs, roleMap) {
  if (
    !Array.isArray(defs) ||
    !defs.length ||
    defs.length > 12 ||
    !roleMap ||
    typeof roleMap !== 'object' ||
    Array.isArray(roleMap)
  )
    return { ok: false, problems: [{ code: 'config_invalid', path: '' }] };
  const keys = new Set(),
    roles = new Set();
  for (const [i, def] of defs.entries()) {
    const result = validateDefinition(def);
    if (!result.ok) return result;
    if (keys.has(def.key))
      return {
        ok: false,
        problems: [{ code: 'definition_invalid', path: 'definitions.' + (i + 1) }],
      };
    keys.add(def.key);
    for (const role of def.roles) roles.add(role);
  }
  const problems = [];
  for (const role of Object.keys(roleMap)) {
    if (!sheetForRole(defs, roleMap, role)) problems.push({ code: 'role_map_invalid', path: role });
  }
  for (const role of roles) {
    if (!Object.hasOwn(roleMap, role)) problems.push({ code: 'role_unmapped', path: role });
  }
  return { ok: !problems.length, problems };
}
