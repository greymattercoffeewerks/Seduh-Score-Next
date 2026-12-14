// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./core/registry.js', () => ({ registerEntry: vi.fn(async () => ({ id: 'entry-1' })) }));
vi.mock('./formats/btc/teams.js', () => ({ createTeam: vi.fn(async () => ({ id: 'team-1' })) }));
vi.mock('./core/registrationApi.js', () => ({ markRegistrationOnRoster: vi.fn(async () => {}) }));

import { registerEntry } from './core/registry.js';
import { createTeam } from './formats/btc/teams.js';
import { markRegistrationOnRoster } from './core/registrationApi.js';
import { createRegistrationSeeder, canSeedFormat } from './registrationSeed.js';

const client = {};
beforeEach(() => vi.clearAllMocks());

describe('registration seeding', () => {
  it('a person goes on the roster as an entry, then the registration is linked to it', async () => {
    const row = {
      id: 'r1',
      email: 'a@x.com',
      contact: { name: 'Aisha', phone: '+6737123456', country: 'BN', cafe: 'Kopi' },
    };
    await createRegistrationSeeder(client)(row, { id: 'e1', org_id: 'o1', format: 'cup_taster' });
    expect(registerEntry).toHaveBeenCalledWith(
      'o1',
      'e1',
      { displayName: 'Aisha', phone: '+6737123456', email: 'a@x.com', cafe: 'Kopi', country: 'BN' },
      client,
    );
    expect(markRegistrationOnRoster).toHaveBeenCalledWith(client, 'o1', 'r1', 'entry-1');
  });
  it('a BTC registration becomes a team with its country', async () => {
    const row = { id: 'r2', email: 'a@x.com', contact: { teamName: 'Team A', country: 'MY' } };
    await createRegistrationSeeder(client)(row, { id: 'e2', org_id: 'o1', format: 'btc' });
    expect(createTeam).toHaveBeenCalledWith('e2', 'Team A', { countryCode: 'MY' }, client);
    expect(markRegistrationOnRoster).toHaveBeenCalledWith(client, 'o1', 'r2', 'team-1');
  });
  it('does not mark the registration when the roster write fails', async () => {
    registerEntry.mockRejectedValueOnce(new Error('boom'));
    const row = { id: 'r3', email: 'a@x.com', contact: { name: 'A', phone: '+6737123456' } };
    await expect(
      createRegistrationSeeder(client)(row, { id: 'e1', org_id: 'o1', format: 'throwdown' }),
    ).rejects.toThrow('boom');
    expect(markRegistrationOnRoster).not.toHaveBeenCalled();
  });
  it('keeps the roster entry when marking fails, and a retry marks the same entry', async () => {
    markRegistrationOnRoster.mockRejectedValueOnce(
      Object.assign(new Error('x'), { hint: 'registration_roster_taken' }),
    );
    const row = { id: 'r4', email: 'a@x.com', contact: { name: 'A', phone: '+6737123456' } };
    const ev = { id: 'e1', org_id: 'o1', format: 'cup_taster' };
    const seed = createRegistrationSeeder(client);
    await expect(seed(row, ev)).rejects.toMatchObject({ hint: 'registration_roster_taken' });
    expect(registerEntry).toHaveBeenCalledTimes(1); // the entry was saved
    await seed(row, ev); // registerEntry is idempotent (dedups by phone), so the retry reuses it
    expect(registerEntry).toHaveBeenCalledTimes(2);
    expect(markRegistrationOnRoster).toHaveBeenLastCalledWith(client, 'o1', 'r4', 'entry-1');
  });
  it('refuses a format with no roster seeding, including prototype names', async () => {
    expect(canSeedFormat('btc')).toBe(true);
    expect(canSeedFormat('toString')).toBe(false);
    await expect(
      createRegistrationSeeder(client)(
        { id: 'r', contact: {} },
        { id: 'e', org_id: 'o', format: 'toString' },
      ),
    ).rejects.toMatchObject({ hint: 'registration_format' });
  });
});
