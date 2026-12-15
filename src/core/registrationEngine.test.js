// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { validateRegistration, ageOn, PERSON_SPEC } from './registrationEngine.js';

const now = new Date('2027-01-12T00:00:00Z');
const person = {
  name: 'Aisha Rahman',
  email: 'a@example.com',
  phone: '+673 712 3456',
  country: 'BN',
  dob: '1999-03-14',
};

describe('registration engine', () => {
  it('refuses a country code that is not on the list', () => {
    const r = validateRegistration(
      PERSON_SPEC,
      { contact: { ...person, country: 'ZZ' }, consent: true },
      { now },
    );
    expect(r.errors.map((e) => e.path)).toEqual(['contact.country']);
  });
  it('counts age exactly on the birthday', () => {
    expect(ageOn('2009-01-12', now)).toBe(18);
    expect(ageOn('2009-01-13', now)).toBe(17);
  });
  it('accepts a one-person registration', () => {
    expect(validateRegistration(PERSON_SPEC, { contact: person, consent: true }, { now }).ok).toBe(
      true,
    );
  });
  it('refuses fake dates, bad email, bad phone and a missing consent', () => {
    expect(ageOn('2001-02-30', now)).toBeNull();
    const r = validateRegistration(
      PERSON_SPEC,
      { contact: { ...person, email: 'nope', phone: '12', dob: '2001-02-30' }, consent: false },
      { now },
    );
    expect(r.errors.map((e) => e.path).sort()).toEqual([
      'consent',
      'contact.dob',
      'contact.email',
      'contact.phone',
    ]);
  });
});
