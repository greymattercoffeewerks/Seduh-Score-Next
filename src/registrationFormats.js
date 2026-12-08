// Which event formats take competitor registrations, and what each asks for. A composition file beside main.js and
// eventSections.js: it is the one place that knows both the generic registration screens (src/core/) and the formats'
// own field lists, so core never names a format (module boundary, handoff §6).
import { PERSON_SPEC } from './core/registrationEngine.js';
import { BTC_REGISTRATION_SPEC } from './formats/btc/registrationSpec.js';

const SPECS = Object.freeze({
  cup_taster: PERSON_SPEC,
  throwdown: PERSON_SPEC,
  btc: BTC_REGISTRATION_SPEC,
});

// The field list for an event format, or null when that format takes no registrations.
export function registrationSpecFor(format) {
  return SPECS[format] ?? null;
}

export function takesRegistrations(format) {
  return registrationSpecFor(format) !== null;
}
