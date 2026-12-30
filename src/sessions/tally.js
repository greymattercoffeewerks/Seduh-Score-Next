// Results and the two screens' read models. Pure. The rule that matters: before the reveal no view carries any guest's
// score, tag or buying answer, only counts of who has locked.
import { withRanks } from './rows.js';
import { isRevealed } from './session.js';
import { pointsOf } from './scales.js';
import { infoLines } from './sampleInfo.js';

// Only an OPEN session shows a sample's details while guests taste, and only for samples already open. A blind session
// sends none of it (not even the filled-in fields) until the reveal.
function openInfo(state) {
  if (state.mode !== 'open') return {};
  const out = {};
  state.samples.forEach((s, i) => {
    if (i <= state.current) out[s.id] = infoLines(s);
  });
  return out;
}

function answersFor(state, sampleId) {
  const out = [];
  for (const [guestId, byGuest] of Object.entries(state.answers)) {
    if (byGuest[sampleId]) out.push({ guestId, ...byGuest[sampleId] });
  }
  return out;
}

const round1 = (n) => Math.round(n * 10) / 10;

// One entry per sample, ranked best first (ties keep the sample order). Never call this for a guest or the projector
// before the reveal: use projectorView / guestView, which check.
export function sampleResults(state) {
  const rows = state.samples.map((sample, order) => {
    const answers = answersFor(state, sample.id);
    const n = answers.length;
    const points = answers.reduce((sum, a) => sum + pointsOf(state.scale, a.score), 0);
    const row = {
      id: sample.id,
      order,
      revealName: sample.revealName,
      revealNote: sample.revealNote,
      info: infoLines(sample),
      n,
      answered: n > 0,
    };
    row.mean = n === 0 ? 0 : points / n;
    if (state.scale === 'reaction') {
      const count = (v) => answers.filter((a) => a.score === v).length;
      row.like = count('like');
      row.neutral = count('neutral');
      row.dislike = count('dislike');
      row.percentLiked = n === 0 ? null : Math.round((row.like / n) * 100);
    } else {
      row.average = n === 0 ? null : round1(points / n);
    }
    if (state.askBuy && state.limits.buyInterest) {
      const buy = (v) => answers.filter((a) => a.buy === v).length;
      row.buy = { yes: buy('yes'), maybe: buy('maybe'), no: buy('no') };
      row.buyN = row.buy.yes + row.buy.maybe + row.buy.no; // only guests who answered the buying question count
    }
    const tagCounts = new Map();
    for (const a of answers) for (const t of a.tags) tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    row.topTags = [...tagCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([tag, count]) => ({ tag, count }));
    return row;
  });
  // A cup nobody rated is not ranked: it comes after every rated cup, in the order it was poured, and says so.
  const rated = rows.filter((r) => r.answered).sort((a, b) => b.mean - a.mean || a.order - b.order);
  const unrated = rows.filter((r) => !r.answered);
  return withRanks([...rated, ...unrated]);
}

// Host only: named guests who ticked "share my details" and what each said they would buy. Paid tier with the buying
// question on; guests who did not tick never appear.
export function namedBuyers(state) {
  if (!state.askBuy || !state.limits.contactList) return [];
  const out = [];
  for (const [id, guest] of Object.entries(state.guests)) {
    if (!guest.shareContact) continue;
    const buys = {};
    for (const s of state.samples) buys[s.id] = state.answers[id][s.id]?.buy ?? null;
    out.push({ nickname: guest.nickname, contact: guest.contact, buys });
  }
  return out;
}

export function lockedCounts(state) {
  const counts = {};
  for (const s of state.samples) counts[s.id] = answersFor(state, s.id).length;
  return counts;
}

export function projectorView(state) {
  const base = {
    name: state.name,
    phase: state.phase,
    guestCount: Object.keys(state.guests).length,
    guestLimit: state.limits.guests,
    nicknames: Object.values(state.guests).map((g) => g.nickname),
    pace: state.pace,
    mode: state.mode,
    info: openInfo(state),
    samples: state.samples.map((s) => s.id),
    current: state.current,
    locked: lockedCounts(state),
  };
  if (!isRevealed(state)) return base;
  return { ...base, results: sampleResults(state) };
}

export function guestView(state, guestId) {
  const guest = state.guests[guestId];
  if (!guest) return null;
  const view = {
    name: state.name,
    phase: state.phase,
    nickname: guest.nickname,
    scale: state.scale,
    askBuy: state.askBuy,
    pace: state.pace,
    mode: state.mode,
    info: openInfo(state),
    descriptors: state.descriptors,
    samples: state.samples.map((s) => s.id),
    current: state.current,
    mine: structuredClone(state.answers[guestId]),
  };
  if (!isRevealed(state)) return view;
  return { ...view, results: sampleResults(state) };
}
