import { validateDefinition } from './sheetDefinition.js';

const text = (value) => typeof value === 'string' && value.trim().length > 0;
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
    if (!text(role)) issue('role_invalid', 'role');
    if (role === 'head') {
      if (head) issue('head_duplicate', 'role');
      head = true;
    }
    if (!text(name) || name.length > 80) issue('name_invalid', 'name');
  }
  return { ok: !problems.length, problems };
}
export function seatProgress(panel, submittedSeats) {
  const submitted = new Set(submittedSeats);
  const total = panel.seats.length;
  const missing = panel.seats.map((s) => s.seat).filter((n) => !submitted.has(n));
  return { done: total - missing.length, total, complete: total > 0 && !missing.length, missing };
}
export function sheetForRole(defs, role) {
  const matches = defs.filter((def) => Array.isArray(def?.roles) && def.roles.includes(role));
  return matches.length === 1 ? matches[0] : null;
}
export function validateRoleMap(defs, panel) {
  const { problems } = validatePanel(panel);
  if (!Array.isArray(defs))
    return { ok: false, problems: [{ code: 'definitions_invalid', path: 'definitions' }] };
  const mapped = new Set();
  for (const [i, def] of defs.entries()) {
    const check = validateDefinition(def);
    for (const { code, path } of check.problems)
      problems.push({ code, path: 'definitions.' + i + '.' + path });
    if (!check.ok) continue;
    for (const role of def.roles) {
      if (mapped.has(role))
        problems.push({ code: 'role_duplicate', path: 'definitions.' + i + '.roles' });
      mapped.add(role);
    }
  }
  if (Array.isArray(panel?.seats))
    for (const [i, row] of panel.seats.entries()) {
      if (!mapped.has(row?.role))
        problems.push({ code: 'role_unmapped', path: 'seats.' + i + '.role' });
    }
  return { ok: !problems.length, problems };
}
