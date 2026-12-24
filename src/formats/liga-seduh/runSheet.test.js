import { describe, it, expect } from 'vitest';
import { deriveLigaPhases, deriveLigaWarnings, currentPhaseLabel, ligaLinks } from './runSheet.js';
import { base, match, entries } from './dashboardFixtures.js';

const byId = (phases, id) => phases.find((p) => p.id === id);
const links = ligaLinks('ev1');

describe('deriveLigaPhases', () => {
  it('before the draw: Setup is under way, Rounds offers "Draw and start", the rest wait', () => {
    const phases = deriveLigaPhases(base());
    expect(phases.map((p) => p.id)).toEqual(['setup', 'rounds', 'cut', 'final', 'published']);
    expect(byId(phases, 'setup').status).toBe('in_progress');
    expect(byId(phases, 'rounds').nextAction).toEqual({
      label: 'Draw and start',
      href: links.console,
    });
    expect(byId(phases, 'cut').status).toBe('waiting');
    expect(byId(phases, 'published').status).toBe('waiting');
  });

  it('with fewer than two brewers Setup is blocked and Rounds waits', () => {
    const phases = deriveLigaPhases(base({ entries: entries.slice(0, 1) }));
    expect(byId(phases, 'setup').status).toBe('blocked');
    expect(byId(phases, 'rounds').status).toBe('waiting');
  });

  it('mid-round: names the open round, counts matches and shows progress', () => {
    const matches = [
      match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true }),
      match(1, 2, ['e4', 'e5', 'e6'], { confirmed: true }),
      match(2, 1, ['e1', 'e4', 'e7'], { counts: { e1: 1 } }),
      match(2, 2, ['e2', 'e5', 'e8']),
    ];
    const rounds = byId(deriveLigaPhases(base({ matches })), 'rounds');
    expect(rounds.label).toBe('Round 2 of 2');
    expect(rounds.status).toBe('in_progress');
    expect(rounds.progress).toEqual({ done: 2, active: 1, total: 4 });
    expect(rounds.count).toContain('R1 2/2');
    expect(rounds.count).toContain('R2 0/2');
  });

  it('a Final judge gap blocks the Final once the cut is clear', () => {
    const matches = [
      match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } }),
    ];
    const three = entries.slice(0, 3);
    const phases = deriveLigaPhases(base({ matches, entries: three }));
    expect(byId(phases, 'rounds').status).toBe('done');
    expect(byId(phases, 'cut').status).toBe('done');
    expect(byId(phases, 'final').status).toBe('blocked');
    expect(byId(phases, 'final').nextAction.label).toBe('Name the Final judges');
    const named = deriveLigaPhases(
      base({ matches, entries: three, judges: [{ slot: 1 }, { slot: 2 }] }),
    );
    expect(byId(named, 'final').nextAction.label).toBe('Start the Final');
  });

  it('Published follows the archive read: done, publish, or only a pointer when unknown', () => {
    const finalMatch = match(0, 1, ['e1', 'e2', 'e3'], {
      isFinal: true,
      confirmed: true,
      counts: { e1: 3, e2: 2 },
      judgeVote: null,
    });
    const regular = match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } });
    const phases = deriveLigaPhases(
      base({ matches: [regular, finalMatch], entries: entries.slice(0, 3), judges: [{}, {}] }),
    );
    expect(byId(phases, 'final').status).toBe('done');
    const withFinal = (published, event) =>
      byId(
        deriveLigaPhases(
          base({
            matches: [regular, finalMatch],
            entries: entries.slice(0, 3),
            judges: [{}, {}],
            published,
            ...(event ? { event } : {}),
          }),
        ),
        'published',
      );
    // unknown (null): never tells the organiser to publish
    expect(withFinal(null)).toMatchObject({
      status: 'in_progress',
      nextAction: null,
      label: 'Results',
    });
    expect(withFinal(false)).toMatchObject({ label: 'Publish the results', status: 'in_progress' });
    expect(withFinal(false).nextAction).toEqual({
      label: 'Go to the Results card',
      href: '#/events/ev1',
    });
    expect(withFinal(true).status).toBe('done');
    expect(withFinal(false, { id: 'ev1', is_test: true }).status).toBe('done');
    expect(currentPhaseLabel(phases)).toBe('Results');
  });
});

describe('deriveLigaWarnings', () => {
  it('asks for the tiebreaker judge on a 1-1-1 match, not before all votes are in', () => {
    const level = match(1, 1, ['e1', 'e2', 'e3'], { counts: { e1: 1, e2: 1, e3: 1 } });
    const partial = match(1, 2, ['e4', 'e5', 'e6'], { counts: { e4: 1 } });
    const out = deriveLigaWarnings(base({ matches: [level, partial] }));
    const judge = out.find((w) => w.id === `judge-${level.id}`);
    expect(judge.severity).toBe('warning');
    expect(judge.text).toContain('tiebreaker judge');
    expect(out.some((w) => w.id.endsWith(partial.id))).toBe(false);
  });

  it('says who wins a walkover and who is marked absent', () => {
    const walk = match(1, 1, ['e1', 'e2'], { type: 'walkover' });
    const absent = match(1, 2, ['e3', 'e4', 'e5'], { absentId: 'e5' });
    const out = deriveLigaWarnings(base({ matches: [walk, absent] }));
    expect(out.find((w) => w.id === `walkover-${walk.id}`).text).toContain('Budi is not here');
    expect(out.find((w) => w.id === `absent-${absent.id}`).text).toContain(
      'Eko is marked as not coming',
    );
  });

  it('flags a tie at the cut only when every match is confirmed and nothing settles it', () => {
    // 4 brewers level on everything: a tie for the one place left after the two clear winners is built from duos
    const m = (a, b, counts) => match(1, 1, [a, b], { counts, confirmed: true });
    const matches = [m('e1', 'e2', { e1: 2 }), m('e3', 'e4', { e3: 2 })];
    const open = base({
      matches: [...matches, match(2, 1, ['e1', 'e3'])],
      entries: entries.slice(0, 4),
    });
    expect(deriveLigaWarnings(open).some((w) => w.id === 'cut-tie')).toBe(false);
    const done = base({ matches, entries: entries.slice(0, 4), judges: [{}, {}] });
    expect(deriveLigaWarnings(done).some((w) => w.id === 'cut-tie')).toBe(true);
    const settled = base({
      matches,
      entries: entries.slice(0, 4),
      judges: [{}, {}],
      settlements: [
        { method: 'coin_toss', tied_entry_ids: ['e2', 'e4'], through_entry_ids: ['e2'] },
      ],
    });
    expect(deriveLigaWarnings(settled).some((w) => w.id === 'cut-tie')).toBe(false);
  });

  it('reports unsent writes, and stays silent when that read failed (null)', () => {
    expect(deriveLigaWarnings(base({ queuedCount: 2 })).some((w) => w.id === 'queued')).toBe(true);
    expect(deriveLigaWarnings(base({ queuedCount: null })).some((w) => w.id === 'queued')).toBe(
      false,
    );
  });
});
