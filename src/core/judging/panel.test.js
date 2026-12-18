import { it, expect } from 'vitest';
import { validatePanel, seatProgress, validateRoleMap, sheetForRole } from './panel.js';
import { validateAnswers } from './sheetAnswers.js';
import { def, points } from './judging.fixture.js';
const seats = Array.from({ length: 10 }, (_, i) => ({
  seat: i + 1,
  name: 'A'.repeat(80),
  role: 'judge',
}));
const panel = { seats: [seats[0], seats[6]] };
it('accepts one to nine unique seats', () => {
  expect(validatePanel({ seats: [seats[0]] }).ok).toBe(true);
  expect(validatePanel({ seats: seats.slice(0, 9) }).ok).toBe(true);
  expect(validatePanel({ seats }).problems[0].code).toBe('seat_count');
  expect(validatePanel({ seats: [] }).ok).toBe(false);
});
it.each([
  { seat: 1 },
  { seat: 0 },
  { seat: 10 },
  { seat: 2.5 },
  { role: '' },
  { role: 'a'.repeat(41) },
  { role: 3 },
  { name: '' },
  { name: 'A'.repeat(81) },
])('rejects a bad second seat %j', (patch) => {
  expect(validatePanel({ seats: [seats[0], { ...seats[1], ...patch }] }).ok).toBe(false);
});
it('limits only the head role to one seat', () => {
  const heads = panel.seats.map((s) => ({ ...s, role: 'head' }));
  expect(validatePanel({ seats: heads }).problems[0].code).toBe('head_duplicate');
  expect(validatePanel({ seats: [heads[0], seats[6]] }).ok).toBe(true);
});
it('counts judge names after trimming spaces in code points', () => {
  const valid = { ...seats[0], name: ' ' + '🙂'.repeat(80) + ' ' };
  expect(validatePanel({ seats: [valid] }).ok).toBe(true);
  expect(validatePanel({ seats: [{ ...valid, name: '🙂'.repeat(81) }] }).ok).toBe(false);
});
it('counts a seat once when every subject has been submitted', () => {
  const subjects = [{ key: 'a' }, { key: 'b' }];
  const partial = [
    { seat: 1, subjectKeys: ['a', 'a', 'z'] },
    { seat: 7, subjectKeys: ['a', 'b'] },
    { seat: 9, subjectKeys: ['a', 'b'] },
  ];
  expect(seatProgress(panel, partial, subjects)).toEqual({
    done: 1,
    total: 2,
    complete: false,
    missing: [1],
  });
  expect(seatProgress(panel, [...partial, { seat: 1, subjectKeys: ['b'] }], subjects)).toEqual({
    done: 2,
    total: 2,
    complete: true,
    missing: [],
  });
  expect(seatProgress({ seats: [] }, [], subjects).complete).toBe(false);
  expect(seatProgress(panel, partial, []).done).toBe(0);
});
it('uses the explicit map even when two sheets list a role', () => {
  const other = { ...def, key: 'other' };
  const defs = [def, other],
    map = { judge: 'other' };
  expect(validateRoleMap(defs, map).ok).toBe(true);
  expect(sheetForRole(defs, map, 'judge')).toBe(other);
  expect(sheetForRole(defs, {}, 'judge')).toBeNull();
  expect(
    validateRoleMap([{ ...def, roles: ['judge', 'extra'] }], { judge: def.key }).problems,
  ).toEqual([{ code: 'role_unmapped', path: 'extra' }]);
  for (const bad of [{ judge: 'unknown' }, { judge: 'other', extra: 'other' }])
    expect(validateRoleMap(defs, bad).problems[0].code).toBe('role_map_invalid');
  expect(validateRoleMap([def, def], map).problems[0].code).toBe('definition_invalid');
});
it('checks nine seats against their assigned role sheets', () => {
  const roles = ['head', 'sensory', 'technical'];
  const full = {
    seats: seats
      .slice(0, 9)
      .map((row, i) => ({ ...row, role: i === 0 ? 'head' : roles[1 + (i % 2)] })),
  };
  const defs = roles.map((role) => ({
    ...def,
    key: role,
    roles: [role],
    lines: [{ ...points, key: role }],
  }));
  const map = Object.fromEntries(roles.map((role) => [role, role]));
  expect(validatePanel(full).ok).toBe(true);
  expect(validateRoleMap(defs, map).ok).toBe(true);
  for (const { role } of full.seats)
    expect(validateAnswers(sheetForRole(defs, map, role), { [role]: 5 }).ok).toBe(true);
  expect(validateAnswers(sheetForRole(defs, map, 'sensory'), { technical: 5 }).ok).toBe(false);
});
