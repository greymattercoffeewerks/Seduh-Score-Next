import { describe, it, expect } from 'vitest';
import {
  COMPETITORS,
  DAY_END,
  DAY_START,
  DROP_FROM,
  DROP_UNTIL,
  MATCHES,
  PUBLISHED_AT,
  captionAt,
  clampMinute,
  clockText,
  heldMinute,
  roomAt,
} from './eventDay.js';

describe('the sample bracket is a real knockout', () => {
  it('has seven matches in time order, and each winner played in the match they won', () => {
    expect(MATCHES).toHaveLength(COMPETITORS.length - 1);
    expect(MATCHES.map((m) => m.at)).toEqual(MATCHES.map((m) => m.at).sort((a, b) => a - b));
    for (const match of MATCHES) {
      expect([match.a, match.b]).toContain(match.winner);
      expect([match.a, match.b]).toContain(match.loser);
      expect(match.winner).not.toBe(match.loser);
    }
  });

  it('sends only winners on, and everyone but the champion loses exactly once', () => {
    for (const match of MATCHES.filter((m) => m.round > 0)) {
      const feeders = MATCHES.filter(
        (m) => m.round === match.round - 1 && Math.floor(m.index / 2) === match.index,
      );
      expect(feeders.map((m) => m.winner)).toEqual([match.a, match.b]);
    }
    const losers = MATCHES.map((m) => m.loser);
    expect(new Set(losers).size).toBe(7);
    expect(losers).not.toContain(MATCHES.at(-1).winner);
  });
});

describe('heldMinute', () => {
  it('is null while the wifi is up', () => {
    expect(heldMinute(700)).toBeNull();
    expect(heldMinute(DROP_FROM - 1)).toBeNull();
    expect(heldMinute(DROP_UNTIL)).toBeNull();
  });
  it('holds at the start of the day’s own drop, until it ends or the visitor restores it', () => {
    expect(heldMinute(DROP_FROM)).toBe(DROP_FROM);
    expect(heldMinute(DROP_UNTIL - 1)).toBe(DROP_FROM);
    expect(heldMinute(DROP_FROM + 5, { restored: true })).toBeNull();
  });
  it('holds at the minute the visitor cut it, and never ahead of now', () => {
    expect(heldMinute(900, { cutAt: 700 })).toBe(700);
    expect(heldMinute(620, { cutAt: 700 })).toBe(620);
  });
});

describe('roomAt', () => {
  it('gives the tablet every result and the crowd only what was sent before the cut', () => {
    const room = roomAt(850, 700);
    expect(room.offline).toBe(true);
    expect(room.tablet.done).toHaveLength(6);
    expect(room.crowd.done).toHaveLength(3);
    expect(room.waiting).toBe(3);
    expect(room.crowd.last).toBe(MATCHES[2]);
  });
  it('agrees everywhere, with nothing waiting, while the wifi is up', () => {
    const room = roomAt(850, null);
    expect(room.offline).toBe(false);
    expect(room.crowd).toEqual(room.tablet);
    expect(room.waiting).toBe(0);
  });
  it('does not show the crowd a published sheet that has not reached them', () => {
    const room = roomAt(PUBLISHED_AT, 940);
    expect(room.tablet.published).toBe(true);
    expect(room.crowd.published).toBe(false);
  });
});

describe('captionAt', () => {
  it.each([
    [DAY_START, null, 'Doors open. Eight competitors are registered.'],
    [560, null, 'The draw is made. Everyone can see who they meet.'],
    [605, null, 'Aiman wins quarter-final 1, 3 to 0.'],
    [745, null, 'Quarter-finals done. Semi-finals are next.'],
    [DROP_FROM, DROP_FROM, 'The venue wifi is down. Scoring carries on.'],
    [795, DROP_FROM, 'The wifi is down. Semi-final 1 is scored and safe on the tablet.'],
    [845, DROP_FROM, 'The wifi is down. 2 results are scored and safe on the tablet.'],
    [DROP_UNTIL, null, 'The wifi is back. Every screen catches up by itself.'],
    [935, null, 'Farah wins the competition.'],
    [DAY_END, null, 'Results are published, with a sheet to open or print.'],
  ])('at %i', (now, held, words) => {
    expect(captionAt(now, held)).toBe(words);
  });
});

it('reads as a clock, and stays inside the day', () => {
  expect(clockText(DAY_START)).toBe('9:00');
  expect(clockText(745.9)).toBe('12:25');
  expect(clampMinute(0)).toBe(DAY_START);
  expect(clampMinute(5000)).toBe(DAY_END);
});
