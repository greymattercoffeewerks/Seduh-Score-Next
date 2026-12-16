// The knockout placing rule, in one place (owner's follow-up, 2026-12-13). A knockout places people by the round they
// lost in and shares the place within a round: competition ranking, so a tie leaves a gap (1, 2, 3, 4, 5, 5, 5, 5, 9).
//
// Pure and format-agnostic: it takes ids already grouped into tiers, best tier first, and numbers them. Deciding WHO is in
// which tier (who won, who lost where, byes, redemption) stays with each format's own bracket code; the server stays the
// only authority on results. Used by Throwdown's and BTC's resultsPublishing.js.
//
// An empty tier takes no place. An id is numbered every time it appears: callers keep their tiers disjoint.

// tiers: array of arrays of ids, best first. Returns [{ id, place, tier }] in tier order (`tier` is the 0-based index
// into the NON-EMPTY tiers). `firstPlace` is the place the first tier takes (1 unless a caller numbers a sub-list).
export function placeTiers(tiers, { firstPlace = 1 } = {}) {
  const placed = [];
  let above = firstPlace - 1;
  let tierIndex = 0;
  for (const tier of tiers) {
    if (!Array.isArray(tier) || tier.length === 0) continue;
    for (const id of tier) placed.push({ id, place: above + 1, tier: tierIndex });
    above += tier.length;
    tierIndex += 1;
  }
  return placed;
}
