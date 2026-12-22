// Liga Seduh match rules, pure: votes in, placings and points out. No clock, network, storage or DOM.
//
// INPUT SHAPE (owner, 2026-12-22): the Stage Manager records how many votes each CUP got, never who voted for whom. A
// dispute is about the count per cup. A match is
//   { type: 'triad' | 'duo' | 'walkover', isFinal?, brewerIds: [ids], counts: { id: n }, judgeVote?: id,
//     revoteCounts?: { id: n } }
// `counts` is the first vote (a cup with no votes may be left out); its total must equal the number of voters: 3 for a
// triad, 2 for a duo, 5 for a Final of three brewers (3 brewers + the 2 external judges simply add to the total), 4 for a
// two-brewer Final. A short total is 'votes' (not ready); a total that is too HIGH, a negative or fractional count, or a cup
// outside the match throws a RangeError (the server refuses it). `revoteCounts` is the second vote among the two cups in
// play, again totalling the number of voters; anything not in that pool, or a wrong total, is simply not ready.
//
// Rules (owner, 2026-12-22, ported from the legacy app's `resolveMatch`, with its gaps closed):
//   points: 1st 3, 2nd 1, 3rd 0 (a duo: 3 and 1). A revote only fixes the ORDER; it never adds to the votes recorded.
//   triad (3 voters): 2-1-0 clean · 3-0-0 sweep (the other two revote) · 1-1-1 deadlock (the tiebreaker judge picks the
//     winner, who is recorded with +1 vote, then the other two revote).
//   duo (2 voters): 2-0 clean · 1-1 the tiebreaker judge picks the winner (+1 vote).
//   Final (3 brewers + 2 external judges = 5 votes): 5-0-0 / 4-1-0 / 3-2-0 / 3-1-1 / 2-2-1. 5-0-0 revotes for 2nd and 3rd;
//     2-2-1 revotes between the level pair (third out); 3-1-1 revotes between the level pair for 2nd and 3rd (the legacy
//     code ordered them by list position, which was arbitrary). A Final revote is cast by all five voters, so it cannot tie.
//     A two-brewer Final (fewer than 3 active) has 4 votes; 2-2 goes to the tiebreaker judge.
//   walkover: the brewer who turned up wins (WALKOVER_POINTS), the one who did not come scores 0.
//
// The database repeats these rules and is the authority; this module previews and explains, and a shared fixture holds
// the two together. Standings are never stored: callers derive them from results (see standings.js).

export const POINTS = Object.freeze({ triad: [3, 1, 0], duo: [3, 1] });
// Not yet confirmed by the owner as the final value (spec Q1); one constant so it changes in one place.
export const WALKOVER_POINTS = 3;
export const WALKOVER_VOTES = 0;
// How many votes a match takes in all.
// One brewer of a regular group of three who did not come to THIS match (they stay in the event and in later rounds).
// The match is then a duo between the two who did, and the absent brewer scores 0. `absentId` is on the match; a Final,
// a duo or a walkover cannot have one.
export function asPresent(match) {
  if (match.absentId == null) return match;
  if (match.type !== 'triad' || match.isFinal || !match.brewerIds.includes(match.absentId))
    throw new RangeError('resolveMatch: only a regular group of three can have one brewer absent');
  return {
    ...match,
    type: 'duo',
    brewerIds: match.brewerIds.filter((id) => id !== match.absentId),
    absentId: null,
    absentWas: match.absentId,
  };
}

export function voterCount(match) {
  match = asPresent(match);
  return match.brewerIds.length + (match.isFinal ? 2 : 0);
}

const isCount = (n) => Number.isInteger(n) && n >= 0;

// The first vote as a count per brewer in the match. Throws on anything the server must refuse.
function tally(match) {
  const counts = Object.fromEntries(match.brewerIds.map((id) => [id, 0]));
  let total = 0;
  for (const [cup, n] of Object.entries(match.counts || {})) {
    if (!(cup in counts) || !match.brewerIds.includes(cup))
      throw new RangeError(`resolveMatch: ${cup} is not in this match`);
    if (!isCount(n))
      throw new RangeError(`resolveMatch: the count for ${cup} must be a whole number, 0 or more`);
    counts[cup] = n;
    total += n;
  }
  if (total > voterCount(match))
    throw new RangeError(`resolveMatch: ${total} votes, but this match takes ${voterCount(match)}`);
  return { counts, total };
}

// A second vote among `pool` cups; every voter casts one. Returns the pool ordered best first, or null while it is not
// complete (a wrong total, a cup outside the pool, a bad count) or level (which an odd number of voters cannot be).
function orderByRevote(pool, revoteCounts, needed) {
  const entries = Object.entries(revoteCounts || {});
  const counts = Object.fromEntries(pool.map((id) => [id, 0]));
  let total = 0;
  for (const [cup, n] of entries) {
    if (!(cup in counts) || !isCount(n)) return null;
    counts[cup] = n;
    total += n;
  }
  if (total !== needed) return null;
  const ordered = [...pool].sort((a, b) => counts[b] - counts[a]);
  for (let i = 1; i < ordered.length; i += 1)
    if (counts[ordered[i]] === counts[ordered[i - 1]]) return null;
  return ordered;
}

const byCountDesc = (counts) => (a, b) => counts[b] - counts[a];

// Which cups the second vote is between, once the first vote has a level place: after a sweep the two that got nothing, after a
// deadlock's judge pick the other two, and the level pair when 1st-2nd or 2nd-3rd are level. null while none is needed (or not
// yet known). The screen uses this to show the revote counter; the rules above decide what the revote does.
export function revotePool(match) {
  match = asPresent(match);
  if (match.type !== 'triad') return null;
  const { counts, total } = tally(match);
  if (total < voterCount(match)) return null;
  const ids = match.brewerIds;
  const [top, mid, bot] = [...ids].sort(byCountDesc(counts));
  if (counts[top] === voterCount(match)) return [mid, bot];
  if (counts[top] === counts[mid] && counts[mid] === counts[bot])
    return ids.includes(match.judgeVote) ? ids.filter((id) => id !== match.judgeVote) : null;
  if (counts[top] === counts[mid]) return [top, mid];
  if (counts[mid] === counts[bot]) return [mid, bot];
  return null;
}

// What the match needs next: 'votes' | 'judge' | 'revote' | 'ready'. The Confirm button shows only at 'ready'.
export function matchStage(match) {
  match = asPresent(match);
  if (match.type === 'walkover') return 'ready';
  const needed = voterCount(match);
  const { counts, total: voted } = tally(match);
  if (voted < needed) return 'votes';
  const ids = match.brewerIds;
  if (match.type === 'duo') {
    if (counts[ids[0]] !== counts[ids[1]]) return 'ready';
    return ids.includes(match.judgeVote) ? 'ready' : 'judge';
  }
  const sorted = [...ids].sort(byCountDesc(counts));
  const [top, mid, bot] = sorted;
  const total = needed;
  if (counts[top] === total)
    return orderByRevote([mid, bot], match.revoteCounts, needed) ? 'ready' : 'revote';
  if (counts[top] === counts[mid] && counts[mid] === counts[bot]) {
    if (!ids.includes(match.judgeVote)) return 'judge';
    const rest = ids.filter((id) => id !== match.judgeVote);
    return orderByRevote(rest, match.revoteCounts, needed) ? 'ready' : 'revote';
  }
  if (counts[top] === counts[mid])
    return orderByRevote([top, mid], match.revoteCounts, needed) ? 'ready' : 'revote';
  if (counts[mid] === counts[bot])
    return orderByRevote([mid, bot], match.revoteCounts, needed) ? 'ready' : 'revote';
  return 'ready';
}

// The result of a match, or null while it is not ready. `kind` says how it was decided:
//   clean | sweep | judge (deadlock settled by the tiebreaker judge) | level_top | level_bottom | walkover
// { placements: [ids best first], points: {id: n}, votesRec: {id: n}, kind, judgeUsed }
export function resolveMatch(match) {
  if (matchStage(match) !== 'ready') return null;
  const absentId = match.absentId ?? null;
  match = asPresent(match);
  const ids = match.brewerIds;
  if (match.type === 'walkover') {
    const [present, absent] = ids;
    return {
      placements: [present, absent],
      points: { [present]: WALKOVER_POINTS, [absent]: 0 },
      votesRec: { [present]: WALKOVER_VOTES, [absent]: 0 },
      kind: 'walkover',
      judgeUsed: false,
    };
  }
  const { counts } = tally(match);
  const needed = voterCount(match);
  const pts = POINTS[match.type];
  const build = (placements, votesRec, kind, judgeUsed = false) => ({
    placements,
    points: Object.fromEntries(placements.map((id, i) => [id, pts[i]])),
    votesRec,
    kind,
    judgeUsed,
    absent: absentId ? [absentId] : [],
  });
  if (match.type === 'duo') {
    const [a, b] = ids;
    if (counts[a] !== counts[b]) {
      const [first, second] = counts[a] > counts[b] ? [a, b] : [b, a];
      return build([first, second], { [first]: counts[first], [second]: counts[second] }, 'clean');
    }
    const winner = match.judgeVote;
    const loser = ids.find((id) => id !== winner);
    return build(
      [winner, loser],
      { [winner]: counts[winner] + 1, [loser]: counts[loser] },
      'judge',
      true,
    );
  }
  const sorted = [...ids].sort(byCountDesc(counts));
  const [top, mid, bot] = sorted;
  const total = needed;
  if (counts[top] === total) {
    const rest = orderByRevote([mid, bot], match.revoteCounts, needed);
    return build([top, ...rest], { [top]: counts[top], [rest[0]]: 0, [rest[1]]: 0 }, 'sweep');
  }
  if (counts[top] === counts[mid] && counts[mid] === counts[bot]) {
    const winner = match.judgeVote;
    const rest = orderByRevote(
      ids.filter((id) => id !== winner),
      match.revoteCounts,
      needed,
    );
    const votesRec = {
      [winner]: counts[winner] + 1,
      [rest[0]]: counts[rest[0]],
      [rest[1]]: counts[rest[1]],
    };
    return build([winner, ...rest], votesRec, 'judge', true);
  }
  const record = Object.fromEntries(ids.map((id) => [id, counts[id]]));
  if (counts[top] === counts[mid]) {
    const pair = orderByRevote([top, mid], match.revoteCounts, needed);
    return build([...pair, bot], record, 'level_top');
  }
  if (counts[mid] === counts[bot]) {
    const pair = orderByRevote([mid, bot], match.revoteCounts, needed);
    return build([top, ...pair], record, 'level_bottom');
  }
  return build(sorted, record, 'clean');
}
