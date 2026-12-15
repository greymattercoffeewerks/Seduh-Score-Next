// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { validateRegistration, ageOn } from '../../core/registrationEngine.js';
import { BTC_REGISTRATION_SPEC } from './registrationSpec.js';

const now = new Date('2027-01-12T00:00:00Z');
const member = (n, dob = '1995-05-05') => ({ name: n, dob });
const team = {
  contact: {
    teamName: 'Kopi Kita Crew',
    country: 'BN',
    email: 'a@example.com',
    phone: '+673 712 3456',
  },
  members: [member('A'), member('B'), member('C'), member('D')],
  consent: true,
};

describe('BTC registration spec', () => {
  it('accepts a BTC team of four with a team name', () => {
    expect(validateRegistration(BTC_REGISTRATION_SPEC, team, { now }).ok).toBe(true);
  });
  it('refuses a team that is not exactly four', () => {
    const r = validateRegistration(
      BTC_REGISTRATION_SPEC,
      { ...team, members: team.members.slice(0, 3) },
      { now },
    );
    expect(r.errors.map((e) => e.path)).toContain('members');
  });
  it('refuses an under-18 on the day before their birthday', () => {
    expect(ageOn('2009-01-13', now)).toBe(17);
    const bad = {
      ...team,
      members: [member('A'), member('B'), member('C', '2009-01-13'), member('D')],
    };
    const r = validateRegistration(BTC_REGISTRATION_SPEC, bad, { now });
    expect(r.errors).toEqual([expect.objectContaining({ path: 'members.2.dob' })]);
  });
  it('requires the team name', () => {
    const r = validateRegistration(
      BTC_REGISTRATION_SPEC,
      { ...team, contact: { ...team.contact, teamName: ' ' } },
      { now },
    );
    expect(r.errors[0].path).toBe('contact.teamName');
  });
});
