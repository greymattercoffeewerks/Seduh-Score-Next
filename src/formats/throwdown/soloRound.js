// The solo round module (bye style), pure: its setup, its words and nothing else. It does not decide a bracket: the
// database does (migration 20261202100000, app.td_advance), and `deriveBracket` turns its rows into matches.
//
// Why it exists (owner, 2026-11-30): with an odd number of brewers one of them has no opponent. A TRUE BYE lets that brewer
// through without brewing, and the bracket always gives it to the same seat, so one brewer can rest round after round. The
// module is a different way to spend that odd seat. The brewer still brews alone (a SOLO ROUND) and the organiser records
// whether they go through:
//   - solo only: the brewer always goes through. Nothing can eliminate them; the brew is shown and recorded.
//   - solo with elimination: the organiser can mark the brewer as having failed it, with a reason from a list the event
//     sets (Over time, Rule breach, or the event's own: "Wrong artwork", "Wrong recipe"). A failed brewer is out.
// Nothing here knows what the failures are: the reasons are free labels an event chooses, so a latte art Throwdown and a
// brewers Throwdown use the same module. The bracket only ever sees "went through" or "failed".
//
// Off (no `solo_round` key in settings.modules) is today's true bye, and leaves no trace on any surface.
//
// Shared with the Throwdown Bracket Planner (community tool) under the pure-logic rule: no DOM, no network, no clock.

export const DEFAULT_REASONS = Object.freeze(['Over time', 'Rule breach']);
export const MAX_REASONS = 8;
export const MAX_REASON_LENGTH = 40;

// The three bye styles an organiser picks between, in the order the setup lists them.
export const BYE_STYLES = Object.freeze(['bye', 'solo', 'solo_elimination']);

export const BYE_STYLE_WORDS = Object.freeze({
  bye: {
    label: 'True bye',
    hint: 'The odd brewer goes through without brewing (today’s behaviour).',
  },
  solo: {
    label: 'Solo round',
    hint: 'The odd brewer brews alone and always goes through.',
  },
  solo_elimination: {
    label: 'Solo round, can be eliminated',
    hint: 'The odd brewer brews alone and is out if the organiser records a failure (for example, over time).',
  },
});

// One reason, tidied: trimmed, inner whitespace collapsed to single spaces. The database applies the same rule.
export function tidyReason(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

// A list of reasons as the database stores it: tidied, no empties, no repeats (case-insensitive), the first MAX_REASONS.
export function tidyReasons(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const r = tidyReason(raw);
    const key = r.toLowerCase();
    if (r === '' || seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out.slice(0, MAX_REASONS);
}

// The setup form's state from what is saved (settings.modules.solo_round), or a fresh one with the module off.
export function soloForm(saved) {
  const on = Boolean(saved);
  const elimination = on && saved?.elimination === true;
  return {
    on,
    elimination,
    reasons: elimination
      ? tidyReasons(saved?.reasons).length
        ? tidyReasons(saved.reasons)
        : [...DEFAULT_REASONS]
      : [...DEFAULT_REASONS],
    reviveFailed: elimination && saved?.revive_failed === true,
  };
}

// The bye style a form (or saved module) means.
export function byeStyleOf(formOrSaved) {
  if (!formOrSaved) return 'bye';
  const on = formOrSaved.on ?? true;
  if (!on) return 'bye';
  return formOrSaved.elimination === true ? 'solo_elimination' : 'solo';
}

// The form for a chosen style, keeping what the organiser already typed (their reasons, the revive choice).
export function soloFormForStyle(style, previous = null) {
  const keep = previous ?? soloForm(null);
  if (style === 'solo')
    return { ...keep, on: true, elimination: false, reasons: keep.reasons, reviveFailed: false };
  if (style === 'solo_elimination') return { ...keep, on: true, elimination: true };
  return { ...keep, on: false, elimination: false, reviveFailed: false };
}

// What the setup stores for this form: nothing when the module is off (so it leaves no trace), else exactly
// { elimination, reasons, revive_failed }. Without elimination the reasons are empty and revive is false, so the same
// choice is stored one way (the database canonicalises the same).
export function soloModuleFromForm(form) {
  if (!form?.on) return {};
  if (!form.elimination) {
    return { solo_round: { elimination: false, reasons: [], revive_failed: false } };
  }
  return {
    solo_round: {
      elimination: true,
      reasons: tidyReasons(form.reasons),
      revive_failed: form.reviveFailed === true,
    },
  };
}

// A problem with the form, as a stable code, or null. With elimination the event needs at least one reason, and each
// reason has to fit.
export function soloProblem(form) {
  if (!form?.on || !form.elimination) return null;
  const raw = (Array.isArray(form.reasons) ? form.reasons : []).map(tidyReason).filter(Boolean);
  if (raw.length === 0) return 'reasons_missing';
  if (raw.some((r) => r.length > MAX_REASON_LENGTH)) return 'reason_too_long';
  if (tidyReasons(raw).length > MAX_REASONS) return 'too_many_reasons';
  return null;
}

export const SOLO_PROBLEM_WORDS = Object.freeze({
  reasons_missing: 'Add at least one reason a solo round can fail, such as “Over time”.',
  reason_too_long: `A reason can be at most ${MAX_REASON_LENGTH} characters.`,
  too_many_reasons: `Use at most ${MAX_REASONS} reasons.`,
});

// ---------- what a surface says ----------

// A solo match, the words a screen uses for its state.
export const SOLO_WORDS = Object.freeze({
  noun: 'Solo round',
  waiting: 'Solo round to brew',
  through: 'Through',
  failed: 'Out',
  pass: 'Went through',
  fail: 'Failed the solo round',
});

// The line under a decided solo match: "Through" or "Out: Over time".
export function soloResultLine(match) {
  if (match?.soloOutcome === 'failed') {
    return match.soloReason ? `${SOLO_WORDS.failed}: ${match.soloReason}` : SOLO_WORDS.failed;
  }
  return SOLO_WORDS.through;
}

// What an audience surface says about a decided solo match: the outcome only. The reason is the organiser's record and
// is never put on a public surface (it is a product choice, flagged in the PR).
export function soloPublicLine(match) {
  return match?.soloOutcome === 'failed' ? SOLO_WORDS.failed : SOLO_WORDS.through;
}

// The hint the console gives for what solo rounds do to the bracket, one sentence.
export function soloModuleWords(form) {
  if (!form?.on) return BYE_STYLE_WORDS.bye.hint;
  return form.elimination ? BYE_STYLE_WORDS.solo_elimination.hint : BYE_STYLE_WORDS.solo.hint;
}
