// Fixtures for the dashboard tests: the shape `loadLiga` returns (matches already joined with seats and counts).
const names = ['Ana', 'Budi', 'Citra', 'Dewi', 'Eko', 'Farid', 'Gita', 'Hari'];
export const entries = names.map((display_name, i) => ({
  id: `e${i + 1}`,
  display_name,
  withdrawn: false,
}));
export const brewers = entries.map((e) => ({
  id: `b-${e.id}`,
  entry_id: e.id,
  withdrawn_after_round: null,
}));

let seq = 0;
// counts: { entryId: votes } for the first stage
export function match(
  round,
  position,
  brewerIds,
  { counts = {}, confirmed = false, ...rest } = {},
) {
  seq += 1;
  return {
    id: `m${seq}`,
    round,
    position,
    type: brewerIds.length === 3 ? 'triad' : 'duo',
    isFinal: false,
    brewerIds,
    devices: {},
    counts,
    revoteCounts: {},
    judgeVote: null,
    absentId: null,
    confirmed,
    ...rest,
  };
}

export const base = (over = {}) => {
  const list = over.entries ?? entries;
  return {
    eventId: 'ev1',
    event: { id: 'ev1', name: 'Liga', org_id: 'org1' },
    settings: { rounds: 2 },
    draws: [],
    entries: list,
    brewers: list.map((e) => ({ id: `b-${e.id}`, entry_id: e.id, withdrawn_after_round: null })),
    settlements: [],
    judges: [],
    queuedCount: 0,
    matches: [],
    ...over,
  };
};
