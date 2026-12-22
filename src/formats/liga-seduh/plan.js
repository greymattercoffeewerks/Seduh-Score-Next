// "What will happen" for a Liga Seduh setup, from counts alone (pure, same rules as the draw in schedule.js): how many
// groups of three and duos a round holds, how many rounds the field can play, and a plain sentence for anything the
// organiser should know. Used by the setup wizard's plan card; nothing here is saved.
import { buildSchedule, groupSizes, maxRounds } from './schedule.js';

export const MIN_BREWERS = 2;
export const COMMUNITY_CAP = 8;

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Find the most rounds a field can really play (a few small fields cannot reach their ceiling).
export function playableRounds(n, seed = 'plan') {
  const ceiling = maxRounds(n);
  for (let r = ceiling; r >= 1; r -= 1) {
    const drawn = buildSchedule({
      brewerIds: Array.from({ length: n }, (_, i) => `b${i}`),
      rounds: r,
      seed,
    });
    if (drawn.ok) return r;
  }
  return 0;
}

export function planSetup({ brewers, rounds, cap = null }) {
  const sizes = groupSizes(brewers);
  const triads = sizes.filter((s) => s === 3).length;
  const duos = sizes.filter((s) => s === 2).length;
  const flags = [];
  if (brewers < MIN_BREWERS)
    return { ok: false, reason: 'too_few', triads: 0, duos: 0, playable: 0, flags: [] };
  if (cap !== null && brewers > cap) flags.push({ code: 'over_cap', cap });
  if (duos) flags.push({ code: 'duos', duos, brewers: duos * 2 });
  const playable = playableRounds(brewers);
  if (rounds > playable)
    return { ok: false, reason: 'too_many_rounds', triads, duos, playable, flags };
  const matchesPerRound = triads + duos;
  return {
    ok: true,
    triads,
    duos,
    playable,
    rounds,
    matchesPerRound,
    matches: matchesPerRound * rounds,
    flags,
  };
}

// One sentence per flag, and the headline, in plain words.
export function planWords(plan, brewers) {
  if (plan.reason === 'too_few')
    return { headline: 'Add at least 2 brewers to plan the event.', notes: [] };
  const notes = plan.flags.map((f) =>
    f.code === 'over_cap'
      ? `The Community plan allows up to ${f.cap} brewers. More needs a paid plan.`
      : `${plural(f.brewers, 'brewer')} play in ${plural(f.duos, 'duo')} each round, because ${brewers} does not divide by 3. A duo scores 3 and 1 points.`,
  );
  if (plan.reason === 'too_many_rounds')
    return {
      headline: `${brewers} brewers can play up to ${plan.playable} ${plan.playable === 1 ? 'round' : 'rounds'} without anyone meeting twice.`,
      notes,
    };
  return {
    headline: `${plural(plan.rounds, 'round')}, ${plural(plan.matchesPerRound, 'match', 'matches')} each: ${[
      plan.triads ? plural(plan.triads, 'group of three', 'groups of three') : null,
      plan.duos ? plural(plan.duos, 'duo') : null,
    ]
      .filter(Boolean)
      .join(' and ')}. Nobody meets the same opponent twice.`,
    notes,
  };
}
