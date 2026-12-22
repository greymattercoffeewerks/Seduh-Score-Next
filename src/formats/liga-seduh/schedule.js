// The Liga Seduh draw, pure. Every round each brewer plays exactly one match, in groups of three ("triads"), with duos
// where the field does not divide by 3 (N mod 3 = 2: one duo; N mod 3 = 1: two duos). Nobody meets the same opponent twice.
// The same code builds the first draw, patches it when a brewer leaves, and redraws unplayed rounds for a late arrival, so
// every case obeys one rule: `playedPairs` are never repeated. The shuffle is core/seededShuffle and the seed is returned
// to be stored with the draw, so a draw can be replayed and explained (the legacy shuffle had no seed).
//
// A group is { type: 'triad' | 'duo' | 'walkover' | 'rest', brewerIds }. A walkover is [present, absent]: the absent brewer
// scores 0 and the one who came wins (resolveMatch.js). A rest is one brewer with no match (a late arrival in a round that
// cannot take them).

import { seededShuffle } from '../../core/seededShuffle.js';
import { partition as sizeGroups } from '../../core/partition.js';

const MAX_ATTEMPTS = 400;
const MAX_NODES = 20000;

export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// The legacy ceiling: each triad uses two new opponents per brewer, so a league of triads fits floor((n - 1) / 2) rounds.
// Deliberately conservative for fields with duos (four brewers could meet three times in pairs); it is also not a promise:
// the draw's own answer ('no_valid_draw') decides, because 5 to 7 brewers cannot actually draw two rounds.
// One exception, the coordinator's call (22 Dec, easy to change): exactly 4 brewers play 3 rounds of two duos and meet
// everyone once. Every other size keeps the cautious rule.
export function maxRounds(n) {
  if (n === 4) return 3;
  return n < 3 ? (n === 2 ? 1 : 0) : Math.floor((n - 1) / 2);
}

export function groupSizes(n) {
  if (n < 2) return [];
  // core/partition's sizing (threes, with duos where the field needs them), duos first.
  return sizeGroups(n, { target: 3, min: 2 }).sort((a, b) => a - b);
}

// Depth-first split of `ids` (already in shuffled order) into groups of the given sizes with no met pair inside a group.
function partition(ids, sizes, met, budget) {
  if (!sizes.length) return ids.length === 0 ? [] : null;
  if (--budget.nodes < 0) return null;
  const [first, ...rest] = ids;
  const size = sizes[0];
  const choose = (start, picked) => {
    if (picked.length === size - 1) {
      const remaining = rest.filter((id) => !picked.includes(id));
      const tail = partition(remaining, sizes.slice(1), met, budget);
      return tail ? [[first, ...picked], ...tail] : null;
    }
    for (let i = start; i < rest.length; i += 1) {
      const candidate = rest[i];
      if (met.has(pairKey(first, candidate)) || picked.some((p) => met.has(pairKey(p, candidate))))
        continue;
      const found = choose(i + 1, [...picked, candidate]);
      if (found) return found;
      if (budget.nodes < 0) return null;
    }
    return null;
  };
  return choose(0, []);
}

// One round for `ids`. duoCounts says how many duos each brewer has had (fair sharing: the fewest go into duos first).
function drawRound(ids, met, duoCounts, seed) {
  const order = seededShuffle(ids, seed);
  const sizes = groupSizes(ids.length);
  if (!sizes.length) return null;
  const duoCount = sizes.filter((s) => s === 2).length;
  const budget = { nodes: MAX_NODES };
  if (duoCount === 0) {
    const triads = partition(order, sizes, met, budget);
    return triads && triads.map((g) => ({ type: 'triad', brewerIds: g }));
  }
  const byFewest = [...order].sort((a, b) => (duoCounts[a] || 0) - (duoCounts[b] || 0));
  const duoMembers = byFewest.slice(0, duoCount * 2);
  const duoSet = new Set(duoMembers);
  const duos = partition(
    duoMembers,
    sizes.filter((s) => s === 2),
    met,
    budget,
  );
  if (!duos) return null;
  const triadIds = order.filter((id) => !duoSet.has(id));
  const triads = partition(
    triadIds,
    sizes.filter((s) => s === 3),
    met,
    budget,
  );
  if (!triads) return null;
  return [
    ...duos.map((g) => ({ type: 'duo', brewerIds: g })),
    ...triads.map((g) => ({ type: 'triad', brewerIds: g })),
  ];
}

function addPairs(groups, met) {
  for (const g of groups) {
    const ids = g.brewerIds;
    if (g.type === 'rest' || g.type === 'walkover') continue;
    for (let i = 0; i < ids.length; i += 1)
      for (let j = i + 1; j < ids.length; j += 1) met.add(pairKey(ids[i], ids[j]));
  }
}

// buildSchedule({ brewerIds, rounds, seed, playedPairs = [], duoCounts = {} })
//   -> { ok: true, seed, rounds: [[group]], duoCounts } | { ok: false, reason, maxRounds }
export function buildSchedule({ brewerIds, rounds, seed, playedPairs = [], duoCounts = {} }) {
  if (typeof seed !== 'string' || !seed)
    throw new TypeError('buildSchedule: a text seed is required');
  if (new Set(brewerIds).size !== brewerIds.length)
    throw new RangeError('buildSchedule: duplicate brewer ids');
  if (!groupSizes(brewerIds.length).length)
    return { ok: false, reason: 'too_few_brewers', maxRounds: 0 };
  const ceiling = maxRounds(brewerIds.length);
  if (!playedPairs.length && rounds > ceiling)
    return { ok: false, reason: 'too_many_rounds', maxRounds: ceiling };
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const met = new Set(playedPairs);
    const counts = { ...duoCounts };
    const out = [];
    let failed = false;
    for (let r = 0; r < rounds && !failed; r += 1) {
      const groups = drawRound(brewerIds, met, counts, `${seed}:${attempt}:${r}`);
      if (!groups) {
        failed = true;
        break;
      }
      addPairs(groups, met);
      for (const g of groups)
        if (g.type === 'duo') for (const id of g.brewerIds) counts[id] = (counts[id] || 0) + 1;
      out.push(groups);
    }
    if (!failed) return { ok: true, seed, rounds: out, duoCounts: counts };
  }
  return { ok: false, reason: 'no_valid_draw', maxRounds: ceiling };
}

// The rules the server re-checks on any draw it is handed. Returns problems; empty means valid.
export function validateSchedule({ brewerIds, rounds, playedPairs = [] }) {
  const problems = [];
  const known = new Set(brewerIds);
  const met = new Set(playedPairs);
  rounds.forEach((groups, r) => {
    const seen = new Set();
    for (const g of groups) {
      const ids = g.brewerIds;
      const okSize =
        (g.type === 'triad' && ids.length === 3) ||
        ((g.type === 'duo' || g.type === 'walkover') && ids.length === 2) ||
        (g.type === 'rest' && ids.length === 1);
      if (!okSize) problems.push(`round ${r + 1}: a ${g.type} has ${ids.length} brewers`);
      for (const id of ids) {
        if (!known.has(id)) problems.push(`round ${r + 1}: ${id} is not in the field`);
        if (seen.has(id)) problems.push(`round ${r + 1}: ${id} appears twice`);
        seen.add(id);
      }
      if (g.type === 'triad' || g.type === 'duo') {
        for (let i = 0; i < ids.length; i += 1) {
          for (let j = i + 1; j < ids.length; j += 1) {
            const key = pairKey(ids[i], ids[j]);
            if (met.has(key)) problems.push(`round ${r + 1}: ${ids[i]} meets ${ids[j]} again`);
            met.add(key);
          }
        }
      }
    }
    for (const id of brewerIds)
      if (!seen.has(id)) problems.push(`round ${r + 1}: ${id} has no match`);
  });
  return problems;
}

// A brewer leaves: in every round from `fromRound` on (0-based, the first unplayed round), only the groups holding them
// change. A triad becomes a duo of the other two; a duo becomes a walkover (absent scores 0, partner wins); a rest or
// walkover holding them is dropped. Nobody else's draw moves.
export function withdrawBrewer(rounds, brewerId, fromRound) {
  return rounds.map((groups, r) => {
    if (r < fromRound) return groups;
    const next = [];
    for (const g of groups) {
      if (!g.brewerIds.includes(brewerId)) {
        next.push(g);
      } else if (g.type === 'triad') {
        next.push({ type: 'duo', brewerIds: g.brewerIds.filter((id) => id !== brewerId) });
      } else if (g.type === 'duo') {
        next.push({
          type: 'walkover',
          brewerIds: [g.brewerIds.find((id) => id !== brewerId), brewerId],
        });
      } else if (g.type === 'walkover' && g.brewerIds[1] === brewerId) {
        next.push(g); // already the absent one: nothing more to change
      }
      // A walkover where the leaver is the brewer who came: both are gone, so the group is dropped. A rest holding the
      // leaver is dropped too.
    }
    return next;
  });
}

// A late arrival joins between rounds: the unplayed rounds are redrawn for the bigger field with `playedPairs` locked.
// A round that cannot take the newcomer is drawn without them and they REST that round (the app says so).
export function addLateBrewer({
  brewerIds,
  newBrewerId,
  remainingRounds,
  seed,
  playedPairs,
  duoCounts = {},
}) {
  const field = [...brewerIds, newBrewerId];
  const whole = buildSchedule({
    brewerIds: field,
    rounds: remainingRounds,
    seed,
    playedPairs,
    duoCounts,
  });
  if (whole.ok) return { ok: true, rounds: whole.rounds, rested: [] };
  const met = new Set(playedPairs);
  const counts = { ...duoCounts };
  const rounds = [];
  const rested = [];
  for (let r = 0; r < remainingRounds; r += 1) {
    let one = buildSchedule({
      brewerIds: field,
      rounds: 1,
      seed: `${seed}:late:${r}`,
      playedPairs: [...met],
      duoCounts: counts,
    });
    let groups;
    if (one.ok) {
      groups = one.rounds[0];
    } else {
      one = buildSchedule({
        brewerIds,
        rounds: 1,
        seed: `${seed}:late:${r}`,
        playedPairs: [...met],
        duoCounts: counts,
      });
      if (!one.ok) return { ok: false, reason: 'no_valid_draw' };
      groups = [...one.rounds[0], { type: 'rest', brewerIds: [newBrewerId] }];
      rested.push(r);
    }
    addPairs(groups, met);
    for (const g of groups)
      if (g.type === 'duo') for (const id of g.brewerIds) counts[id] = (counts[id] || 0) + 1;
    rounds.push(groups);
  }
  return { ok: true, rounds, rested };
}
