// Liga Seduh match rules, pure: votes in, placings and points out. No clock, network, storage or DOM.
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
export const FINAL_JUDGE_SLOTS = Object.freeze(['judge_1', 'judge_2']);

function voterIds(match) {
  return match.isFinal ? [...match.brewerIds, ...FINAL_JUDGE_SLOTS] : [...match.brewerIds];
}

// Votes are { voterId: cupOwnerId }. The two Final judges vote under the slots judge_1 and judge_2.
function tally(match) {
  const counts = Object.fromEntries(match.brewerIds.map((id) => [id, 0]));
  const voters = new Set(voterIds(match));
  for (const [voter, cup] of Object.entries(match.votes || {})) {
    if (!voters.has(voter))
      throw new RangeError(`resolveMatch: ${voter} is not a voter in this match`);
    if (!(cup in counts))
      throw new RangeError(`resolveMatch: ${voter} voted for ${cup}, who is not in this match`);
    counts[cup] += 1;
  }
  return counts;
}

function votedCount(match) {
  return Object.keys(match.votes || {}).length;
}

// A revote among `pool` cups, cast by every voter in `voters`. Returns the pool ordered best first, or null while
// incomplete (or if a voter named a cup outside the pool, or the count is level, which the voter counts below prevent).
function orderByRevote(pool, revote, voters) {
  const entries = Object.entries(revote || {});
  if (entries.length < voters.length) return null;
  const counts = Object.fromEntries(pool.map((id) => [id, 0]));
  for (const voter of voters) {
    const cup = revote[voter];
    if (!(cup in counts)) return null;
    counts[cup] += 1;
  }
  const ordered = [...pool].sort((a, b) => counts[b] - counts[a]);
  for (let i = 1; i < ordered.length; i += 1)
    if (counts[ordered[i]] === counts[ordered[i - 1]]) return null;
  return ordered;
}

const byCountDesc = (counts) => (a, b) => counts[b] - counts[a];

// What the match needs next: 'votes' | 'judge' | 'revote' | 'ready'. The Confirm button shows only at 'ready'.
export function matchStage(match) {
  if (match.type === 'walkover') return 'ready';
  const voters = voterIds(match);
  if (votedCount(match) < voters.length) return 'votes';
  const counts = tally(match);
  const ids = match.brewerIds;
  if (match.type === 'duo') {
    if (counts[ids[0]] !== counts[ids[1]]) return 'ready';
    return ids.includes(match.judgeVote) ? 'ready' : 'judge';
  }
  const sorted = [...ids].sort(byCountDesc(counts));
  const [top, mid, bot] = sorted;
  const total = voters.length;
  if (counts[top] === total)
    return orderByRevote([mid, bot], match.revote, voters) ? 'ready' : 'revote';
  if (counts[top] === counts[mid] && counts[mid] === counts[bot]) {
    if (!ids.includes(match.judgeVote)) return 'judge';
    const rest = ids.filter((id) => id !== match.judgeVote);
    return orderByRevote(rest, match.revote, voters) ? 'ready' : 'revote';
  }
  if (counts[top] === counts[mid])
    return orderByRevote([top, mid], match.revote, voters) ? 'ready' : 'revote';
  if (counts[mid] === counts[bot])
    return orderByRevote([mid, bot], match.revote, voters) ? 'ready' : 'revote';
  return 'ready';
}

// The result of a match, or null while it is not ready. `kind` says how it was decided:
//   clean | sweep | judge (deadlock settled by the tiebreaker judge) | level_top | level_bottom | walkover
// { placements: [ids best first], points: {id: n}, votesRec: {id: n}, kind, judgeUsed }
export function resolveMatch(match) {
  if (matchStage(match) !== 'ready') return null;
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
  const counts = tally(match);
  const voters = voterIds(match);
  const pts = POINTS[match.type];
  const build = (placements, votesRec, kind, judgeUsed = false) => ({
    placements,
    points: Object.fromEntries(placements.map((id, i) => [id, pts[i]])),
    votesRec,
    kind,
    judgeUsed,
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
  const total = voters.length;
  if (counts[top] === total) {
    const rest = orderByRevote([mid, bot], match.revote, voters);
    return build([top, ...rest], { [top]: counts[top], [rest[0]]: 0, [rest[1]]: 0 }, 'sweep');
  }
  if (counts[top] === counts[mid] && counts[mid] === counts[bot]) {
    const winner = match.judgeVote;
    const rest = orderByRevote(
      ids.filter((id) => id !== winner),
      match.revote,
      voters,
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
    const pair = orderByRevote([top, mid], match.revote, voters);
    return build([...pair, bot], record, 'level_top');
  }
  if (counts[mid] === counts[bot]) {
    const pair = orderByRevote([mid, bot], match.revote, voters);
    return build([top, ...pair], record, 'level_bottom');
  }
  return build(sorted, record, 'clean');
}
