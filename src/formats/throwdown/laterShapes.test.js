import { it, expect } from 'vitest';
import { previewShape } from './bracketPreview.js';
import { createBracketPreviewCard, flagWords } from './bracketPreviewCard.js';
import { rulesLockStrip } from './rulesLockStrip.js';
import { finalFields, playInFields } from './laterShapes.fixture.js';

for (let entrants = 2; entrants <= 64; entrants++) {
  it('checks both alternative shapes for ' + entrants, () => {
    const normal = previewShape({ entrants });
    expect(previewShape({ entrants, finalOfThree: false, playIn: false })).toEqual(normal);
    const three = previewShape({ entrants, finalOfThree: true });
    const final = three.rounds.at(-1);
    expect(three.rounds.map((r) => r.through)).toEqual(
      finalFields[entrants] ?? finalFields[entrants + 1],
    );
    expect(final.enter).toBe(entrants === 2 ? 2 : 3);
    expect(final.matches).toBe(1);
    expect(three.totals.finalSize).toBe(final.enter);
    expect(three.thirdPlace.played).toBe(false);
    expect(three.totals.matches).toBe(entrants === 2 ? 1 : entrants - 2);
    const play = previewShape({ entrants, playIn: true });
    const [, ...fields] = playInFields.find(([limit]) => limit >= entrants);
    expect(play.rounds.map((r) => r.through)).toEqual(fields);
    expect(play.rounds[0].matches).toBe(entrants - fields[0]);
    expect(play.totals.byes).toBe(2 * fields[0] - entrants);
    expect(play.rounds.slice(1).every((r) => r.byes === 0)).toBe(true);
    if (!play.totals.byes) expect(play).toEqual(normal);
  });
}
it('explains the play-in, final and skipped third place', () => {
  const play = previewShape({ entrants: 21, playIn: true });
  expect(flagWords(play.flags[0]).text).toBe('Round 1 has 5 matches and 11 byes.');
  const three = previewShape({ entrants: 3, finalOfThree: true });
  expect(three.flags.map((f) => flagWords(f).title)).toEqual([
    'Final of three',
    'No separate 3rd place match',
  ]);
});
it('keeps each comparison independent, off by default and read only', () => {
  const card = (over) =>
    createBracketPreviewCard({ rosterCount: 21, thirdPlace: true, plan: { open: true }, ...over });
  const normal = card({});
  expect(normal.textContent).not.toMatch(/Play-in first round|Final of three/);
  const play = card({ playIn: true });
  expect(play.textContent).toContain('Play-in first round');
  expect(play.textContent).toContain('21 → 16 → 8 → 4 → 2 → 1');
  expect(play.textContent).not.toContain('Final of three');
  const three = card({ finalOfThree: true });
  expect(three.textContent).toContain('Final of three');
  expect(three.textContent).not.toContain('Play-in first round');
  expect(three.querySelectorAll('button,input,select').length).toBe(
    normal.querySelectorAll('button,input,select').length,
  );
});
it('has no strip without data and a wrapping read-only status on a phone', () => {
  expect(rulesLockStrip()).toBeNull();
  expect(rulesLockStrip({})).toBeNull();
  const strip = rulesLockStrip({
    locked: true,
    lockedAt: '2026-12-22T08:00:00Z',
    lockedBy: '<b>Owner</b>',
  });
  expect(
    strip.matches('.td-card.td-rules-lock[role=status][aria-live=polite][aria-atomic=true]'),
  ).toBe(true);
  expect(strip.textContent).toContain('Rules locked');
  expect(strip.textContent).toContain('Locked by <b>Owner</b>');
  expect(strip.textContent).toContain('Unlock the rules before changing');
  expect(strip.querySelector('time').dateTime).toBe('2026-12-22T08:00:00Z');
  expect(strip.querySelector('b,button,input,a')).toBeNull();
  expect(rulesLockStrip({ locked: false }).textContent).toBe('Rules unlocked');
});
