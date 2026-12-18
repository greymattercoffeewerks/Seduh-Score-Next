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
  { role: ' ' },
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
it('counts distinct assigned seats, including after reopening', () => {
  expect(seatProgress(panel, [7, 7, 2])).toEqual({
    done: 1,
    total: 2,
    complete: false,
    missing: [1],
  });
  expect(seatProgress(panel, [7, 1, 1])).toEqual({
    done: 2,
    total: 2,
    complete: true,
    missing: [],
  });
  expect(seatProgress({ seats: [] }, [])).toEqual({
    done: 0,
    total: 0,
    complete: false,
    missing: [],
  });
});
it('maps each role once without choosing between conflicting sheets', () => {
  expect(validateRoleMap([def], panel).ok).toBe(true);
  expect(sheetForRole([def], 'judge')).toBe(def);
  expect(sheetForRole([def], 'other')).toBeNull();
  expect(validateRoleMap([], panel).problems[0].code).toBe('role_unmapped');
  const conflicting = [def, { ...def, key: 'second' }];
  expect(sheetForRole(conflicting, 'judge')).toBeNull();
  expect(validateRoleMap(conflicting, panel).problems[0].code).toBe('role_duplicate');
});

it('checks nine seats against their own role sheets and rejects a cross-role answer', () => {
  const roles = ['head', 'sensory', 'technical'];
  const full = {
    seats: seats.slice(0, 9).map((row, i) => ({
      ...row,
      role: i === 0 ? roles[0] : roles[1 + (i % 2)],
    })),
  };
  const defs = roles.map((role) => ({
    ...def,
    key: role,
    roles: [role],
    lines: [{ ...points, key: role }],
  }));
  expect(validateRoleMap(defs, full).ok).toBe(true);
  for (const { role } of full.seats) {
    expect(validateAnswers(sheetForRole(defs, role), { [role]: 5 }).ok).toBe(true);
  }
  expect(validateAnswers(sheetForRole(defs, 'sensory'), { technical: 5 }).ok).toBe(false);
});
