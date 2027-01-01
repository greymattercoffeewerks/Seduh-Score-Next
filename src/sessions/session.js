// The state of one session and the only ways to change it. Pure: every function takes a state and returns
// { state, error } (error is a code, or null); nothing here touches the DOM, network or storage. The same checks are what
// a database door will repeat, because the client is never the authority.
//
// phase: 'lobby' (guests join) -> 'tasting' (samples open one at a time) -> 'revealed' (names and results shown) -> 'ended'.
import { limitsFor, checkJoin, checkSamples } from './limits.js';
import { isValidScore } from './scales.js';
import { cleanTags, DEFAULT_DESCRIPTORS } from './descriptors.js';
import { cleanDetails, REVEAL_MODES } from './sampleInfo.js';

const BUY_VALUES = ['yes', 'maybe', 'no'];
const MAX_NICKNAME = 24;

const done = (state) => ({ state, error: null });
const refuse = (state, error) => ({ state, error });
const copy = (state) => structuredClone(state);

// samples: [{ id: 'A', revealName: 'Ethiopia Guji, washed', revealNote?: 'Roasted by ...' }]
export const PACES = ['guided', 'open'];

export function createSession({
  name,
  tier = 'community',
  scale = 'reaction',
  askBuy = false,
  pace = 'guided',
  mode = 'blind',
  samples,
  overrides,
  descriptors,
}) {
  const limits = limitsFor(tier, overrides);
  const cleanName = String(name ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  if (cleanName === '') return refuse(null, 'name_required');
  const sampleCheck = checkSamples(limits, samples?.length ?? 0);
  if (!sampleCheck.ok) return refuse(null, sampleCheck.reason);
  if (!limits.scales.includes(scale)) return refuse(null, 'scale_not_in_tier');
  if (askBuy && !limits.buyInterest) return refuse(null, 'buy_not_in_tier');
  if (!PACES.includes(pace)) return refuse(null, 'bad_pace');
  if (!REVEAL_MODES.includes(mode)) return refuse(null, 'bad_mode');
  return done({
    name: cleanName,
    tier,
    limits,
    scale,
    askBuy,
    pace,
    mode,
    descriptors: descriptors ?? [...DEFAULT_DESCRIPTORS],
    samples: samples.map((s) => ({
      id: s.id,
      revealName: s.revealName ?? '',
      revealNote: s.revealNote ?? '',
      details: cleanDetails(s.details),
    })),
    phase: 'lobby',
    current: -1,
    guests: {},
    answers: {},
  });
}

export function joinGuest(state, { id, nickname, shareContact = false, contact = '' }) {
  if (state.phase === 'ended') return refuse(state, 'session_ended');
  if (state.guests[id]) return done(state); // joining twice with the same id changes nothing
  const nick = String(nickname ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NICKNAME);
  if (nick === '') return refuse(state, 'nickname_required');
  const fit = checkJoin(state.limits, Object.keys(state.guests).length);
  if (!fit.ok) return refuse(state, fit.reason);
  const next = copy(state);
  next.guests[id] = {
    nickname: nick,
    shareContact: Boolean(shareContact),
    // contact is kept only when the guest ticked the box
    contact: shareContact
      ? String(contact ?? '')
          .trim()
          .slice(0, 120)
      : '',
  };
  next.answers[id] = {};
  return done(next);
}

// The host fills in what a cup is, before the tasting starts: a name and any of the optional details. A blank value
// clears that field. Only in the lobby: once guests are tasting, what they were shown must not change under them.
export function editSample(state, sampleId, patch) {
  if (state.phase !== 'lobby') return refuse(state, 'wrong_phase');
  const i = state.samples.findIndex((s) => s.id === sampleId);
  if (i < 0) return refuse(state, 'unknown_sample');
  const next = copy(state);
  const sample = next.samples[i];
  if (patch && 'revealName' in patch)
    sample.revealName = String(patch.revealName ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  if (patch?.details) sample.details = cleanDetails({ ...sample.details, ...patch.details });
  return done(next);
}

export function startTasting(state) {
  if (state.phase !== 'lobby') return refuse(state, 'wrong_phase');
  const next = copy(state);
  next.phase = 'tasting';
  // 'open': every cup is open at once, guests pick any order. 'guided': the host opens them one by one.
  next.current = state.pace === 'open' ? state.samples.length - 1 : 0;
  return done(next);
}

export function openNextSample(state) {
  if (state.phase !== 'tasting') return refuse(state, 'wrong_phase');
  if (state.pace === 'open') return refuse(state, 'all_open');
  if (state.current >= state.samples.length - 1) return refuse(state, 'no_more_samples');
  const next = copy(state);
  next.current += 1;
  return done(next);
}

// answer: { score, tags?, buy? }. Only an open sample, only once per guest and sample (a locked answer stays).
export function submitAnswer(state, guestId, sampleId, answer) {
  if (state.phase !== 'tasting') return refuse(state, 'wrong_phase');
  if (!state.guests[guestId]) return refuse(state, 'unknown_guest');
  const index = state.samples.findIndex((s) => s.id === sampleId);
  if (index < 0 || index > state.current) return refuse(state, 'sample_not_open');
  if (state.answers[guestId][sampleId]) return done(state);
  if (!isValidScore(state.scale, answer?.score)) return refuse(state, 'bad_score');
  let buy = null;
  if (state.askBuy && answer.buy != null) {
    if (!BUY_VALUES.includes(answer.buy)) return refuse(state, 'bad_buy');
    buy = answer.buy;
  }
  const next = copy(state);
  next.answers[guestId][sampleId] = {
    score: answer.score,
    tags: cleanTags(answer.tags, state.descriptors),
    buy,
  };
  return done(next);
}

export function reveal(state) {
  if (state.phase !== 'tasting') return refuse(state, 'wrong_phase');
  const next = copy(state);
  next.phase = 'revealed';
  return done(next);
}

export function endSession(state) {
  if (state.phase !== 'revealed') return refuse(state, 'wrong_phase');
  const next = copy(state);
  next.phase = 'ended';
  return done(next);
}

export const isRevealed = (state) => state.phase === 'revealed' || state.phase === 'ended';
