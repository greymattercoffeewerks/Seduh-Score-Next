// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  deriveRegistrationStatus,
  canSeedToRoster,
  feeRuleProblem,
  paymentDueAt,
} from './registrationGate.js';

const at = '2027-01-12T01:00:00Z';
const hoursLater = (h) => new Date(Date.parse(at) + h * 3600000);
const deadline = { mode: 'deadline', deadlineHours: 48 };

describe('registration payment gate', () => {
  it('no fee: ready at once', () => {
    expect(deriveRegistrationStatus({ registeredAt: at }, { mode: 'none' }).status).toBe('ready');
  });
  it('deadline: waits, then lapses, and only a ready one is seeded', () => {
    const early = deriveRegistrationStatus({ registeredAt: at }, deadline, hoursLater(26));
    expect(early).toEqual({ status: 'awaiting_payment', hoursLeft: 22 });
    const late = deriveRegistrationStatus({ registeredAt: at }, deadline, hoursLater(48));
    expect(late.status).toBe('lapsed');
    expect(canSeedToRoster(early.status)).toBe(false);
    expect(canSeedToRoster(late.status)).toBe(false);
  });
  it('a late tick reinstates a lapsed registration', () => {
    const s = deriveRegistrationStatus(
      { registeredAt: at, feeReceivedAt: hoursLater(60) },
      deadline,
      hoursLater(70),
    );
    expect(s.status).toBe('ready');
    expect(canSeedToRoster(s.status)).toBe(true);
  });
  it('no deadline: unpaid waits for ever, paid is ready', () => {
    const open = { mode: 'open' };
    expect(deriveRegistrationStatus({ registeredAt: at }, open, hoursLater(9999)).status).toBe(
      'awaiting_payment',
    );
    expect(deriveRegistrationStatus({ registeredAt: at, feeReceivedAt: at }, open).status).toBe(
      'ready',
    );
  });
  it('withdrawn and on-roster win over payment', () => {
    expect(deriveRegistrationStatus({ registeredAt: at, withdrawnAt: at }, deadline).status).toBe(
      'withdrawn',
    );
    expect(deriveRegistrationStatus({ registeredAt: at, onRosterAt: at }, deadline).status).toBe(
      'on_roster',
    );
  });
  it('checks the fee rule and names the due moment', () => {
    expect(feeRuleProblem({ mode: 'deadline', deadlineHours: 0 })).not.toBeNull();
    expect(feeRuleProblem({ mode: 'deadline', deadlineHours: 48 })).toBeNull();
    expect(feeRuleProblem({ mode: 'nope' })).not.toBeNull();
    expect(paymentDueAt(at, deadline).toISOString()).toBe('2027-01-14T01:00:00.000Z');
    expect(paymentDueAt(at, { mode: 'open' })).toBeNull();
  });
});
