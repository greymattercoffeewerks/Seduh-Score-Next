// The sample event day on the landing page, as pure data: what each screen knows at a given minute. No DOM, no clock,
// no network. eventDayDemo.js draws it. The names are invented and the page says it is a sample.
//
// Two times matter. `now` is the time in the room: the organiser's tablet always has it. `held` is the minute the
// venue wifi went down (null while it is up): the projector and the crowd's phones stay on what they knew then.

export const DAY_START = 9 * 60;
export const DAY_END = 16 * 60 + 20;
export const RESTING_MINUTE = 12 * 60 + 25; // where the opening play-through stops: the semi-finals are next
export const DOORS_UNTIL = 9 * 60 + 15;
export const DRAW_UNTIL = 10 * 60;
export const PUBLISHED_AT = 16 * 60;
// The day's own wifi drop, so a visitor who only presses Play sees one too.
export const DROP_FROM = 12 * 60 + 50;
export const DROP_UNTIL = 13 * 60 + 32;

export const EVENT_NAME = 'Sample Throwdown';
export const COMPETITORS = ['Aiman', 'Hana', 'Dewi', 'Eka', 'Bella', 'Galih', 'Chandra', 'Farah'];
export const ROUND_NAMES = ['Quarter-final', 'Semi-final', 'Final'];

const RESULTS = [
  { at: 600, round: 0, index: 0, winner: 0, votes: '3 to 0' },
  { at: 640, round: 0, index: 1, winner: 3, votes: '2 to 1' },
  { at: 680, round: 0, index: 2, winner: 4, votes: '2 to 1' },
  { at: 720, round: 0, index: 3, winner: 7, votes: '3 to 0' },
  { at: 790, round: 1, index: 0, winner: 3, votes: '2 to 1' },
  { at: 840, round: 1, index: 1, winner: 7, votes: '2 to 1' },
  { at: 930, round: 2, index: 0, winner: 7, votes: '2 to 1' },
];

// Each match with its two competitors, taken from the matches that feed it.
export const MATCHES = RESULTS.map((result) => {
  const feeder = (slot) =>
    result.round === 0
      ? slot
      : RESULTS.find((r) => r.round === result.round - 1 && r.index === slot).winner;
  const a = feeder(result.index * 2);
  const b = feeder(result.index * 2 + 1);
  const name =
    result.round === 2 ? ROUND_NAMES[2] : `${ROUND_NAMES[result.round]} ${result.index + 1}`;
  return { ...result, name, a, b, loser: a === result.winner ? b : a };
});

export const clampMinute = (minute) => Math.min(DAY_END, Math.max(DAY_START, minute));

export function clockText(minute) {
  return `${Math.floor(minute / 60)}:${String(Math.floor(minute % 60)).padStart(2, '0')}`;
}

export const inScriptedDrop = (now) => now >= DROP_FROM && now < DROP_UNTIL;

/**
 * The minute the crowd's screens are stuck on, or null while the wifi is up.
 * `cutAt` is when the visitor switched it off (null if they did not); `restored` is true once they switched the
 * scripted drop back on early.
 */
export function heldMinute(now, { cutAt = null, restored = false } = {}) {
  if (cutAt !== null) return Math.min(cutAt, now);
  return inScriptedDrop(now) && !restored ? DROP_FROM : null;
}

/** What someone who last heard at `minute` knows. */
export function knownAt(minute) {
  const done = MATCHES.filter((match) => match.at <= minute);
  return {
    minute,
    done,
    last: done.at(-1) ?? null,
    next: MATCHES.find((match) => match.at > minute) ?? null,
    published: minute >= PUBLISHED_AT,
  };
}

/** The whole room at `now`: the tablet's view, the crowd's view, and how many results are waiting to be sent. */
export function roomAt(now, held) {
  const tablet = knownAt(now);
  const crowd = held === null ? tablet : knownAt(held);
  return { tablet, crowd, offline: held !== null, waiting: tablet.done.length - crowd.done.length };
}

/** One sentence on what is happening, for the line beside the clock (and for screen readers). */
export function captionAt(now, held, { restored = false } = {}) {
  const { tablet, waiting } = roomAt(now, held);
  const { last } = tablet;
  const winner = last && COMPETITORS[last.winner];
  if (held !== null) {
    if (waiting === 0) return 'The venue wifi is down. Scoring carries on.';
    const what =
      waiting === 1 ? `${last.round === 2 ? 'The final' : last.name} is` : `${waiting} results are`;
    return `The wifi is down. ${what} scored and safe on the tablet.`;
  }
  if (now < DOORS_UNTIL) return 'Doors open. Eight competitors are registered.';
  if (now < DRAW_UNTIL) return 'The draw is made. Everyone can see who they meet.';
  if (!restored && now >= DROP_UNTIL && now < DROP_UNTIL + 18)
    return 'The wifi is back. Every screen catches up by itself.';
  if (tablet.published) return 'Results are published, with a sheet to open or print.';
  if (last.round === 2) return `${winner} wins the competition.`;
  if (last === MATCHES[3] && now - last.at > 18)
    return 'Quarter-finals done. Semi-finals are next.';
  return `${winner} wins ${last.name.toLowerCase()}, ${last.votes}.`;
}
