// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { matchStage, resolveMatch } from './resolveMatch.js';

// The shared parity fixture: the cases below are the INPUTS; the expected stage and result come from resolveMatch and are
// written to supabase/tests/fixtures/liga-parity.json, which pgTAP 135 plays against the real database (app.liga_resolve
// over rows built from the same inputs). The copy embedded in the SQL file is held equal to the file here, so neither side
// can drift alone. To regenerate after a rule change: LIGA_PARITY_WRITE=1 npx vitest run parityFixture (then update the SQL).
// Brewers are named a, b, c in seat order; for a walkover the first is the one who came.
const CASES = [
  { name: 'triad clean 2-1-0', type: 'triad', brewers: ['a', 'b', 'c'], counts: { a: 2, b: 1 } },
  {
    name: 'triad clean, winner in seat 3',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { a: 0, b: 1, c: 2 },
  },
  { name: 'triad votes still missing', type: 'triad', brewers: ['a', 'b', 'c'], counts: { a: 2 } },
  { name: 'triad no votes', type: 'triad', brewers: ['a', 'b', 'c'], counts: {} },
  {
    name: 'triad sweep waits for the revote',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { b: 3 },
  },
  {
    name: 'triad sweep, revote orders the other two',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { b: 3 },
    revoteCounts: { c: 2, a: 1 },
  },
  {
    name: 'triad sweep, revote with a wrong total',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { b: 3 },
    revoteCounts: { c: 1, a: 1 },
  },
  {
    name: 'triad sweep, revote names the sweeper',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { b: 3 },
    revoteCounts: { b: 2, a: 1 },
  },
  {
    name: 'triad deadlock waits for the judge',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { a: 1, b: 1, c: 1 },
  },
  {
    name: 'triad deadlock, judge picked, waits for the revote',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { a: 1, b: 1, c: 1 },
    judgeVote: 'c',
  },
  {
    name: 'triad deadlock, judge and revote',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { a: 1, b: 1, c: 1 },
    judgeVote: 'c',
    revoteCounts: { a: 1, b: 2 },
  },
  {
    name: 'triad deadlock, a revote all for one cup',
    type: 'triad',
    brewers: ['a', 'b', 'c'],
    counts: { a: 1, b: 1, c: 1 },
    judgeVote: 'a',
    revoteCounts: { b: 3 },
  },
  // a brewer who did not come to a group of three: the other two play it as a duo (resolveMatch is given that duo)
  {
    name: 'triad with one absent: clean 2-0',
    type: 'triad',
    absent: 'b',
    brewers: ['a', 'b', 'c'],
    counts: { c: 2 },
  },
  {
    name: 'triad with one absent: votes missing',
    type: 'triad',
    absent: 'a',
    brewers: ['a', 'b', 'c'],
    counts: { b: 1 },
  },
  {
    name: 'triad with one absent: 1-1 waits for the judge',
    type: 'triad',
    absent: 'c',
    brewers: ['a', 'b', 'c'],
    counts: { a: 1, b: 1 },
  },
  {
    name: 'triad with one absent: 1-1 and the judge picks',
    type: 'triad',
    absent: 'a',
    brewers: ['a', 'b', 'c'],
    counts: { b: 1, c: 1 },
    judgeVote: 'c',
  },
  { name: 'duo clean 2-0', type: 'duo', brewers: ['a', 'b'], counts: { b: 2 } },
  { name: 'duo votes missing', type: 'duo', brewers: ['a', 'b'], counts: { b: 1 } },
  { name: 'duo 1-1 waits for the judge', type: 'duo', brewers: ['a', 'b'], counts: { a: 1, b: 1 } },
  {
    name: 'duo 1-1 judge picks',
    type: 'duo',
    brewers: ['a', 'b'],
    counts: { a: 1, b: 1 },
    judgeVote: 'b',
  },
  { name: 'walkover', type: 'walkover', brewers: ['a', 'b'], counts: {} },
  {
    name: 'final 5-0-0 waits for the revote',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 5 },
  },
  {
    name: 'final 5-0-0 with revote',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 5 },
    revoteCounts: { b: 2, c: 3 },
  },
  {
    name: 'final 4-1-0 clean',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 4, c: 1 },
  },
  {
    name: 'final 3-2-0 clean',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { b: 3, c: 2 },
  },
  {
    name: 'final 4 votes is short of five',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 3, b: 1 },
  },
  {
    name: 'final 2-2-1 waits for the level pair revote',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 2, b: 2, c: 1 },
  },
  {
    name: 'final 2-2-1 level pair revote',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 2, b: 2, c: 1 },
    revoteCounts: { b: 3, a: 2 },
  },
  {
    name: 'final 3-1-1 level pair revote for 2nd and 3rd',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { a: 3, b: 1, c: 1 },
    revoteCounts: { c: 4, b: 1 },
  },
  {
    name: 'final 3-1-1 waits for the revote',
    type: 'triad',
    isFinal: true,
    brewers: ['a', 'b', 'c'],
    counts: { c: 3, a: 1, b: 1 },
  },
  {
    name: 'two-brewer final 3-1 clean',
    type: 'duo',
    isFinal: true,
    brewers: ['a', 'b'],
    counts: { a: 3, b: 1 },
  },
  {
    name: 'two-brewer final 2-2 waits for the judge',
    type: 'duo',
    isFinal: true,
    brewers: ['a', 'b'],
    counts: { a: 2, b: 2 },
  },
  {
    name: 'two-brewer final 2-2 judge picks',
    type: 'duo',
    isFinal: true,
    brewers: ['a', 'b'],
    counts: { a: 2, b: 2 },
    judgeVote: 'a',
  },
];

function expectFor(c) {
  const match = {
    type: c.absent ? 'duo' : c.type,
    isFinal: !!c.isFinal,
    brewerIds: c.absent ? c.brewers.filter((b) => b !== c.absent) : c.brewers,
    counts: c.counts,
    ...(c.judgeVote ? { judgeVote: c.judgeVote } : {}),
    ...(c.revoteCounts ? { revoteCounts: c.revoteCounts } : {}),
  };
  const stage = matchStage(match);
  const res = resolveMatch(match);
  return {
    stage,
    ...(res
      ? {
          kind: res.kind,
          judgeUsed: res.judgeUsed,
          placements: res.placements,
          points: res.points,
          votesRec: res.votesRec,
        }
      : {}),
  };
}

function build() {
  return {
    note:
      'Liga Seduh match results. Source of truth: resolveMatch.js (stage 1), checked against app.liga_resolve by pgTAP 135. ' +
      'Brewers a, b, c are seat 1, 2, 3 (a walkover: the first came). absent: that brewer did not come to the group of three; the other two play a duo. counts is the first vote per cup, revoteCounts the second. ' +
      'Regenerate with LIGA_PARITY_WRITE=1 npx vitest run parityFixture, then paste into the SQL file.',
    cases: CASES.map((c) => ({ ...c, expect: expectFor(c) })),
  };
}

describe('the Liga Seduh parity fixture', () => {
  const root = process.cwd();
  const file = join(root, 'supabase', 'tests', 'fixtures', 'liga-parity.json');
  if (process.env.LIGA_PARITY_WRITE) writeFileSync(file, JSON.stringify(build(), null, 2) + '\n');
  const fixture = JSON.parse(readFileSync(file, 'utf8'));

  it('is what resolveMatch returns for each case', () => {
    expect(fixture).toEqual(build());
  });

  it('covers every stage and kind the rules can produce', () => {
    const stages = new Set(fixture.cases.map((c) => c.expect.stage));
    expect([...stages].sort()).toEqual(['judge', 'ready', 'revote', 'votes']);
    const kinds = new Set(fixture.cases.map((c) => c.expect.kind).filter(Boolean));
    expect([...kinds].sort()).toEqual([
      'clean',
      'judge',
      'level_bottom',
      'level_top',
      'sweep',
      'walkover',
    ]);
  });

  it('is embedded unchanged in pgTAP 135', () => {
    const sql = readFileSync(join(root, 'supabase', 'tests', '135_liga_parity.sql'), 'utf8');
    const embedded = sql.split('-- parity-fixture:begin')[1].split('-- parity-fixture:end')[0];
    expect(JSON.parse(embedded.split('$fx$')[1])).toEqual(fixture);
  });
});
