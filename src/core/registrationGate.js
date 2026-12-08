// The payment gate for competitor registration. Seduh Score takes no payment: "fee received" is the ORGANISER'S own
// note (a tick and a date). Whether a registration may be seeded onto the roster is DERIVED here from that note,
// the event's fee rule and the clock, never stored, so it cannot drift from the facts (same rule as standings).
//
// feeRule: { mode: 'none' | 'deadline' | 'open', deadlineHours }
//   none      no fee: ready at once
//   deadline  fee due `deadlineHours` after registering; unpaid after that is `lapsed` (not seeded)
//   open      fee with no deadline: waits as `awaiting_payment` until the organiser ticks it
export const FEE_MODES = Object.freeze(['none', 'deadline', 'open']);
export const MAX_DEADLINE_HOURS = 24 * 60;

export function feeRuleProblem(rule) {
  if (!rule || !FEE_MODES.includes(rule.mode)) return 'Choose how the fee works.';
  if (rule.mode === 'deadline') {
    const h = rule.deadlineHours;
    if (!Number.isInteger(h) || h < 1 || h > MAX_DEADLINE_HOURS) {
      return `The deadline is a whole number of hours, 1 to ${MAX_DEADLINE_HOURS}.`;
    }
  }
  return null;
}

const toMs = (v) => (v == null ? null : new Date(v).getTime());

// reg: { registeredAt, feeReceivedAt?, withdrawnAt?, onRosterAt? }; now: Date | ISO string | ms.
// -> { status, hoursLeft }  status: withdrawn | on_roster | ready | awaiting_payment | lapsed
export function deriveRegistrationStatus(reg, rule, now = Date.now()) {
  if (reg.withdrawnAt) return { status: 'withdrawn', hoursLeft: null };
  if (reg.onRosterAt) return { status: 'on_roster', hoursLeft: null };
  if (rule.mode === 'none' || reg.feeReceivedAt) return { status: 'ready', hoursLeft: null };
  if (rule.mode === 'open') return { status: 'awaiting_payment', hoursLeft: null };
  const due = toMs(reg.registeredAt) + rule.deadlineHours * 3600000;
  const left = due - toMs(now);
  if (left <= 0) return { status: 'lapsed', hoursLeft: 0 };
  return { status: 'awaiting_payment', hoursLeft: Math.ceil(left / 3600000) };
}

// Only a ready registration is seeded. A lapsed one becomes ready again if the organiser ticks "fee received" late.
export function canSeedToRoster(status) {
  return status === 'ready';
}

// The deadline moment, for the email and the page ("by 14 Jan 2027, 09:14"); null when there is none.
export function paymentDueAt(registeredAt, rule) {
  if (rule.mode !== 'deadline') return null;
  return new Date(toMs(registeredAt) + rule.deadlineHours * 3600000);
}
