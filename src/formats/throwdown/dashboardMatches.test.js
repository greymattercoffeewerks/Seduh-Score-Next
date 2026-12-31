import { describe, it, expect } from 'vitest';
import { bracketOf, entriesOf, match } from './dashboardFixtures.js';
import {
  buildDashboardMatches,
  dashboardMatches,
  dashboardResult,
  dashboardTitle,
  matchProgress,
} from './dashboardMatches.js';

const SETTINGS = { judge_count: 3, modules: {} };
const entries = entriesOf(8);
const quarters = (matches) => bracketOf(entries, [{ matches }]);
const progress = (m, settings = SETTINGS) =>
  matchProgress(quarters([m]).rounds[0].matches[0], settings);

describe('matchProgress', () => {
  it('counts the votes in, and says when a full panel is level rather than ready', () => {
    expect(progress(match(['e1', 'e2']))).toBe('Not started');
    expect(progress(match(['e1', 'e2'], { votes: [1, 1] }))).toBe('2 of 3 votes');
    expect(progress(match(['e1', 'e2'], { votes: [2, 1] }))).toBe('All votes are in');
    expect(progress(match(['e1', 'e2'], { votes: [2, 2] }))).toBe('Level at 2–2');
  });

  it('says a match with an empty slot is waiting', () => {
    expect(progress(match(['e1', null]))).toBe('Waiting for a brewer');
  });

  it('never says "Not started" for a round decided on scoresheets, which takes no taps', () => {
    const settings = { ...SETTINGS, modules: { scoresheet: { cups: { final: 2 } } } };
    expect(progress(match(['e1', 'e2']), settings)).toBe('On scoresheets');
    expect(progress(match(['e1', 'e2']), SETTINGS)).toBe('Not started');
  });
});

describe('dashboardTitle', () => {
  const title = (m) => dashboardTitle(quarters([m]).rounds[0].matches[0]);
  it('names the winner first, whichever side they sat on', () => {
    expect(title(match(['e1', 'e2'], { result: 'votes', votes: [1, 2] }))).toBe(
      'Competitor 2 beat Competitor 1',
    );
  });
  it('claims no winner while the match is open, however far ahead one side is', () => {
    expect(title(match(['e1', 'e2'], { votes: [3, 0] }))).toBe('Competitor 1 vs Competitor 2');
  });
});

describe('dashboardResult', () => {
  const said = (m) => {
    const built = quarters([m]).rounds[0].matches[0];
    return [dashboardTitle(built), dashboardResult(built)];
  };
  it('gives the votes in the order of the title, whichever slot the winner sat in', () => {
    expect(said(match(['e1', 'e2'], { result: 'votes', votes: [1, 2] }))).toEqual([
      'Competitor 2 beat Competitor 1',
      '2 to 1',
    ]);
    expect(said(match(['e1', 'e2'], { result: 'votes', votes: [3, 0] }))[1]).toBe('3 to 0');
  });
  it('says a walkover in words, with no score', () => {
    expect(said(match(['e1', 'e2'], { result: 'walkover', walkoverWinner: 2 }))).toEqual([
      'Competitor 2 beat Competitor 1',
      'Walkover',
    ]);
  });
});

describe('dashboardMatches', () => {
  it('lists open matches in bracket order, then results newest first, and leaves byes out', () => {
    const { rows, more } = dashboardMatches(
      quarters([
        match(['e1', 'e2'], { result: 'votes', votes: [3, 0], at: '2026-11-27T10:00:00Z' }),
        match(['e3', null], { result: 'bye' }),
        match(['e5', 'e6'], { result: 'votes', votes: [2, 1], at: '2026-11-27T10:20:00Z' }),
        match(['e7', 'e8']),
      ]),
    );
    expect(rows.map((r) => r.match.id)).toEqual(['r1m4', 'r1m3', 'r1m1']);
    expect(more).toBe(0);
  });

  it('caps the list and links to the rest', () => {
    const bracket = quarters([
      match(['e1', 'e2']),
      match(['e3', 'e4']),
      match(['e5', 'e6']),
      match(['e7', 'e8']),
    ]);
    expect(dashboardMatches(bracket, 3)).toMatchObject({ more: 1 });
    const eight = bracketOf(entriesOf(16), [
      { matches: Array.from({ length: 8 }, (_, i) => match([`e${2 * i + 1}`, `e${2 * i + 2}`])) },
    ]);
    const card = buildDashboardMatches({ bracket: eight, settings: SETTINGS, href: '#/m' });
    expect(card.querySelectorAll('li')).toHaveLength(6);
    expect(card.querySelector('a').textContent).toBe('See 2 more on the Matches page');
    expect(card.querySelector('a').getAttribute('href')).toBe('#/m');
  });

  it('draws a square per judge for a tap-voted match only, and says the same in words', () => {
    const bracket = quarters([
      match(['e1', 'e2'], { votes: [1, 0] }),
      match(['e3', 'e4'], { result: 'votes', votes: [3, 0] }),
    ]);
    const card = buildDashboardMatches({ bracket, settings: SETTINGS, href: '#/m' });
    const [open, decided] = card.querySelectorAll('li');
    expect(open.querySelectorAll('.td-dash-votes i')).toHaveLength(3);
    expect(open.querySelectorAll('.td-dash-votes .is-in')).toHaveLength(1);
    expect(open.querySelector('.td-dash-votes').getAttribute('aria-hidden')).toBe('true');
    expect(open.textContent).toContain('1 of 3 votes');
    expect(decided.querySelector('.td-dash-votes')).toBeNull();
    expect(decided.textContent).toContain('Competitor 3 beat Competitor 4');
    expect(decided.textContent).toContain('3 to 0');
  });
});
