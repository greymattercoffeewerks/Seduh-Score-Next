import { describe, it, expect } from 'vitest';
import { describeStandings, buildStandingsPreview } from './standingsPreview.js';
import { base, match, entries } from './dashboardFixtures.js';

const confirmed = (a, b, counts) => match(1, 1, [a, b], { counts, confirmed: true });

describe('describeStandings', () => {
  it('is empty until a match is confirmed', () => {
    expect(describeStandings(base()).state).toBe('empty');
    expect(describeStandings(base({ matches: [match(1, 1, ['e1', 'e2', 'e3'])] })).state).toBe(
      'empty',
    );
  });

  it('puts the cut line after the Final field and keeps the table order', () => {
    const matches = [
      match(1, 1, ['e1', 'e2', 'e3', 'e4'].slice(0, 3), {
        counts: { e1: 2, e2: 1 },
        confirmed: true,
      }),
    ];
    const view = describeStandings(base({ matches, entries: entries.slice(0, 5) }));
    expect(view.state).toBe('rows');
    expect(view.rows[0]).toMatchObject({ name: 'Ana', points: 3, position: 1 });
    expect(view.rows).toHaveLength(5);
    expect(view.cutAfter).toBe(3);
  });

  it('names who is level at the cut instead of guessing, then the recorded method once settled', () => {
    const matches = [confirmed('e1', 'e2', { e1: 2 }), confirmed('e3', 'e4', { e3: 2 })];
    const data = base({ matches, entries: entries.slice(0, 4) });
    expect(describeStandings(data).note).toMatch(
      /level on points, 1st places and votes at the cut/,
    );
    const settled = base({
      matches,
      entries: entries.slice(0, 4),
      settlements: [
        { method: 'coin_toss', tied_entry_ids: ['e2', 'e4'], through_entry_ids: ['e4'] },
      ],
    });
    const view = describeStandings(settled);
    expect(view.note).toBe('Level at the cut, settled by coin toss (recorded).');
    // the brewer who went through is above the line
    expect(view.rows.slice(0, view.cutAfter).map((r) => r.name)).toContain('Dewi');
    expect(view.rows.slice(0, view.cutAfter).map((r) => r.name)).not.toContain('Budi');
  });

  it('puts the cut line after the real Final field when a withdrawn brewer ranks in the top 3', () => {
    const matches = [
      match(1, 1, ['e1', 'e2', 'e3'], { counts: { e1: 2, e2: 1 }, confirmed: true }),
      match(1, 2, ['e4', 'e5'], { counts: { e4: 2 }, confirmed: true }),
    ];
    const data = base({ matches, entries: entries.slice(0, 5) });
    data.brewers[0].withdrawn_after_round = 1; // Ana leads on points but cannot reach the Final
    const view = describeStandings(data);
    const above = view.rows.slice(0, view.cutAfter).map((r) => r.name);
    expect(above).toHaveLength(3);
    expect(above).not.toContain('Ana');
  });

  it('greys and tags a brewer who withdrew, but keeps their row', () => {
    const matches = [
      match(1, 1, ['e1', 'e2', 'e3'], { counts: { e1: 2, e2: 1 }, confirmed: true }),
    ];
    const data = base({ matches, entries: entries.slice(0, 3) });
    data.brewers[2].withdrawn_after_round = 1;
    const card = buildStandingsPreview(data);
    const gone = card.querySelector('.liga-dash-gone');
    expect(gone.textContent).toContain('Citra');
    expect(gone.textContent).toContain('Withdrew');
  });
});
