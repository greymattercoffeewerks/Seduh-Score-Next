// Limits for a session, as data. A paid session and the free Community tier differ only by these numbers and by which
// features are on; screens and doors read this, they never hard-code a number. Owner decisions 2026-12-29: Community
// 20 guests and 4 samples, a paid session 60 guests and 12 samples; the build allows up to 20 samples as a setting.
export const MAX_SAMPLES_SETTING = 20;

export const TIERS = Object.freeze({
  community: Object.freeze({
    guests: 20,
    samples: 4,
    scales: Object.freeze(['reaction']),
    buyInterest: false,
    contactList: false,
    ownLook: false,
  }),
  session: Object.freeze({
    guests: 60,
    samples: 12,
    scales: Object.freeze(['reaction', 'ten']),
    buyInterest: true,
    contactList: true,
    ownLook: true,
  }),
});

// A tier's limits with optional per-session overrides (for example a host given 20 samples by hand). Samples never go
// above MAX_SAMPLES_SETTING; a bad override falls back to the tier's number.
export function limitsFor(tier, overrides = {}) {
  const base = TIERS[tier] ?? TIERS.community;
  const whole = (v, fallback, max) => (Number.isInteger(v) && v >= 1 ? Math.min(v, max) : fallback);
  return {
    ...base,
    guests: whole(overrides.guests, base.guests, 1000),
    samples: whole(overrides.samples, base.samples, MAX_SAMPLES_SETTING),
  };
}

// {ok:true} or {ok:false, reason}. `reason` is a code a screen translates.
export function checkJoin(limits, guestCount) {
  return guestCount < limits.guests ? { ok: true } : { ok: false, reason: 'guests_full' };
}

export function checkSamples(limits, sampleCount) {
  if (sampleCount < 1) return { ok: false, reason: 'no_samples' };
  return sampleCount <= limits.samples ? { ok: true } : { ok: false, reason: 'too_many_samples' };
}
