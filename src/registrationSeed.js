// Seeding a READY registration onto the roster. A composition file beside main.js: it is the one place that knows both
// the generic registration screens (src/core/) and what each format's roster holds (a person's event entry; a BTC
// team), so core never names a format (module boundary, handoff §6). The database refuses anything not ready
// (mark_registration_on_roster), so the gate cannot be skipped by calling this with a stale row.
import { registerEntry } from './core/registry.js';
import { markRegistrationOnRoster } from './core/registrationApi.js';
import { createTeam } from './formats/btc/teams.js';

// What each format puts on its roster for a registration row. Returns the id the registration is linked to.
const SEEDERS = Object.freeze({
  cup_taster: seedPerson,
  throwdown: seedPerson,
  btc: seedTeam,
});

async function seedPerson(row, event, client) {
  const c = row.contact ?? {};
  const entry = await registerEntry(
    event.org_id,
    event.id,
    {
      displayName: c.name,
      phone: c.phone,
      email: row.email,
      cafe: c.cafe || null,
      country: c.country || null,
    },
    client,
  );
  return entry.id;
}

async function seedTeam(row, event, client) {
  const c = row.contact ?? {};
  const team = await createTeam(event.id, c.teamName, { countryCode: c.country || null }, client);
  return team.id;
}

export function canSeedFormat(format) {
  return Object.hasOwn(SEEDERS, format);
}

// (client) -> seedRegistration(row, event): puts the registration on its format's roster, then records the link.
export function createRegistrationSeeder(client) {
  return async function seedRegistration(row, event) {
    const seed = SEEDERS[event.format];
    if (!seed || !Object.hasOwn(SEEDERS, event.format)) {
      const err = new Error('this format has no roster seeding');
      err.hint = 'registration_format';
      throw err;
    }
    const rosterRef = await seed(row, event, client);
    await markRegistrationOnRoster(client, event.org_id, row.id, rosterRef);
  };
}
