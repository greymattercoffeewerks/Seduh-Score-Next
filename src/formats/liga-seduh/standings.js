// The Liga Seduh league table, derived (never stored) from confirmed regular matches. Pure.
// Order: points, then 1st places, then votes received. Brewers level on all three share a position (core/ranking.js).
// Final matches never feed the table. A brewer who withdrew keeps their finished matches and their row; the row is
// flagged so the screens can grey it out and the Final can skip it.

import { chainComparators, rank } from '../../core/ranking.js';
import { resolveMatch } from './resolveMatch.js';

export const byTable = chainComparators(
  (a, b) => b.points - a.points,
  (a, b) => b.wins - a.wins,
  (a, b) => b.votes - a.votes,
);

// brewers: [{ id, withdrawnAfterRound?, ... }] (extra fields pass through). matches: [{ isFinal, type, brewerIds, ... }]
// whose result is derived here from the raw vote counts, so a caller cannot hand in a result the counts do not give.
export function deriveStandings(brewers, matches) {
  const rows = new Map(
    brewers.map((b) => [
      b.id,
      {
        ...b,
        played: 0,
        wins: 0,
        seconds: 0,
        thirds: 0,
        votes: 0,
        points: 0,
        walkoversWon: 0,
        walkoversMissed: 0,
        withdrawn: b.withdrawnAfterRound != null,
      },
    ]),
  );
  for (const match of matches) {
    if (match.isFinal || !match.confirmed) continue;
    const result = resolveMatch(match);
    if (!result) continue;
    for (const id of result.absent ?? []) {
      const row = rows.get(id);
      if (row) row.walkoversMissed += 1; // did not come to this match: nothing played, 0 points
    }
    result.placements.forEach((id, i) => {
      const row = rows.get(id);
      if (!row) return;
      if (result.kind === 'walkover' && i === 1) {
        row.walkoversMissed += 1; // did not come: no match played, no finish, 0 points
        return;
      }
      row.played += 1;
      row.points += result.points[id];
      row.votes += result.votesRec[id];
      if (i === 0) row.wins += 1;
      else if (i === 1) row.seconds += 1;
      else row.thirds += 1;
      if (result.kind === 'walkover') row.walkoversWon += 1;
    });
  }
  return rank([...rows.values()], byTable).map(({ item, position }) => ({ ...item, position }));
}
