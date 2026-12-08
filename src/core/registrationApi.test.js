import { describe, it, expect } from 'vitest';
import { fakeClient } from './registrationTestKit.js';
import {
  submitRegistration,
  statusOf,
  registrantName,
  registrationFormUrl,
  describeRegistrationHint,
  saveRegistrationSettings,
} from './registrationApi.js';

const settings = { fee_mode: 'deadline', fee_deadline_hours: 48 };
const row = (o = {}) => ({
  registered_at: '2027-01-12T01:00:00Z',
  fee_received_on: null,
  withdrawn_at: null,
  on_roster_at: null,
  contact: {},
  email: 'a@x.com',
  ...o,
});

describe('registration api', () => {
  it('derives status the same way the gate does', () => {
    const t = Date.parse('2027-01-13T01:00:00Z');
    expect(statusOf(row(), settings, t)).toEqual({ status: 'awaiting_payment', hoursLeft: 24 });
    expect(statusOf(row(), settings, t + 30 * 3600000).status).toBe('lapsed');
    expect(
      statusOf(row({ fee_received_on: '2027-01-14' }), settings, t + 99 * 3600000).status,
    ).toBe('ready');
  });
  it('names a registration by team, then person, then email', () => {
    expect(registrantName(row({ contact: { teamName: 'Crew', name: 'A' } }))).toBe('Crew');
    expect(registrantName(row({ contact: { name: 'A' } }))).toBe('A');
    expect(registrantName(row())).toBe('a@x.com');
  });
  it('builds the form link from the page address', () => {
    expect(
      registrationFormUrl('bba', 'e1', { origin: 'https://www.seduhscore.com', pathname: '/app/' }),
    ).toBe('https://www.seduhscore.com/app/#/register/bba/e1');
  });
  it('turns a refusal hint into words and an unknown one into a generic line', () => {
    expect(describeRegistrationHint('registration_full')).toBe('Every place is taken.');
    expect(describeRegistrationHint('nonsense')).toBe('Something went wrong. Try again.');
  });
  it('submit: success, a refusal with its hint, and no answer', async () => {
    const ok = fakeClient({
      functions: {
        'registration-submit': () => ({
          data: { ok: true, registration: { reference: 'SS-1' }, email: 'sent' },
          error: null,
        }),
      },
    });
    expect(await submitRegistration(ok, {})).toMatchObject({ ok: true, email: 'sent' });
    const refused = {
      error: { context: { status: 409, json: async () => ({ hint: 'registration_closed' }) } },
    };
    const closed = fakeClient();
    closed.functions.invoke = async () => ({ data: null, error: refused.error });
    expect(await submitRegistration(closed, {})).toMatchObject({
      ok: false,
      hint: 'registration_closed',
      message: 'Registration has closed.',
    });
    const offline = fakeClient();
    offline.functions.invoke = async () => {
      throw new Error('net');
    };
    expect((await submitRegistration(offline, {})).message).toMatch(/may or may not/);
  });
  it('save sends the deadline only for the deadline rule', async () => {
    const c = fakeClient();
    await saveRegistrationSettings(c, 'o', 'e', {
      isOpen: true,
      placeLimit: 24,
      closesAt: null,
      feeMode: 'open',
      feeDeadlineHours: 48,
      feeNote: null,
      refPrefix: 'SS',
      autoRelease: false,
    });
    expect(c.rpc).toHaveBeenCalledWith(
      'save_registration_settings',
      expect.objectContaining({ p_fee_deadline_hours: null, p_place_limit: 24 }),
    );
  });
});
