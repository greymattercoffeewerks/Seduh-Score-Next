import { describe, it, expect, vi } from 'vitest';
import { renderMatchCard } from './matchCard.js';

const NAMES = { a: 'Dewi', b: 'Eko', c: 'Nur Aisyah Binti Mohd Zulkifli' };
const nameOf = (id) => NAMES[id];
const triad = (counts, extra = {}) => ({
  id: 'm1',
  round: 1,
  position: 1,
  type: 'triad',
  brewerIds: ['a', 'b', 'c'],
  counts,
  revoteCounts: {},
  judgeVote: null,
  confirmed: false,
  ...extra,
});
const handlers = () => ({
  setVotes: vi.fn(),
  pickJudge: vi.fn(),
  confirmResult: vi.fn(),
  reopen: vi.fn(),
  markAbsent: vi.fn(),
});
const mount = (match, extra = {}) => {
  const h = handlers();
  return { h, root: renderMatchCard(match, { nameOf, handlers: h, ...extra }) };
};

describe('renderMatchCard', () => {
  it('short of votes: counter only, no Confirm', () => {
    const { root } = mount(triad({ b: 2 }));
    expect(root.dataset.stage).toBe('votes');
    expect(root.textContent).toContain('2 of 3 votes in');
    expect(root.textContent).not.toContain('Confirm result');
  });
  it('a clean 2-1-0 shows the preview and Confirm, which sends the placings it showed', () => {
    const { root, h } = mount(triad({ b: 2, a: 1 }));
    expect(root.dataset.stage).toBe('ready');
    expect(root.querySelector('.liga-result').textContent).toContain('1st Eko');
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Confirm result').click();
    expect(h.confirmResult).toHaveBeenCalledWith(['b', 'a', 'c']);
  });
  it('a sweep asks for a revote between the other two before Confirm shows', () => {
    const { root, h } = mount(triad({ b: 3 }));
    expect(root.dataset.stage).toBe('revote');
    expect(root.textContent).toContain('Revote');
    expect(root.textContent).not.toContain('Confirm result');
    root.querySelector('.liga-note-box [data-cup="a"]').click();
    expect(h.setVotes).toHaveBeenCalledWith('revote', 'a', 1, {
      total: 1,
      need: 3,
      what: 'revotes',
    });
  });
  it('a 1-1-1 deadlock asks the judge first, then the revote', () => {
    const { root, h } = mount(triad({ a: 1, b: 1, c: 1 }));
    expect(root.dataset.stage).toBe('judge');
    root.querySelector('[aria-label="The judge picks Eko"]').click();
    expect(h.pickJudge).toHaveBeenCalledWith('b');
    const after = mount(triad({ a: 1, b: 1, c: 1 }, { judgeVote: 'b' })).root;
    expect(after.dataset.stage).toBe('revote');
    // the revote is between the two level cups only (a and c), never the judge's pick
    const pool = [...after.querySelectorAll('.liga-note-box [data-cup]')].map((n) => n.dataset.cup);
    expect(pool.sort()).toEqual(['a', 'c']);
  });
  it('a duo that is level (1-1) asks the judge', () => {
    const { root } = mount({
      id: 'm2',
      round: 1,
      position: 2,
      type: 'duo',
      brewerIds: ['a', 'b'],
      counts: { a: 1, b: 1 },
      revoteCounts: {},
      judgeVote: null,
      confirmed: false,
    });
    expect(root.dataset.stage).toBe('judge');
    expect(root.textContent).toContain('tiebreaker judge');
  });
  it('a walkover shows who won and the points, and can be confirmed', () => {
    const { root } = mount({
      id: 'm3',
      round: 1,
      position: 3,
      type: 'walkover',
      brewerIds: ['a', 'b'],
      counts: {},
      revoteCounts: {},
      judgeVote: null,
      confirmed: false,
    });
    expect(root.textContent).toContain('Dewi wins by walkover (Eko did not come)');
    expect(root.textContent).toContain('Confirm result');
  });
  it('confirmed: counters are inert, Undo asks for a second tap, and locks away once the Final started', () => {
    const m = triad({ b: 2, a: 1 }, { confirmed: true });
    const { root, h } = mount(m);
    root.querySelector('[data-cup="a"]').click();
    expect(h.setVotes).not.toHaveBeenCalled();
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Undo result').click();
    expect(h.reopen).toHaveBeenCalledWith(['b', 'a', 'c']);
    expect(mount(m, { reopenArmed: true }).root.textContent).toContain('Tap again');
    expect(
      [...mount(m, { locked: true }).root.querySelectorAll('button')].some((b) =>
        /Undo/.test(b.textContent),
      ),
    ).toBe(false);
  });
  it('a confirmed Final has no Undo result: it is undone with Undo the Final', () => {
    const { root } = mount(triad({ a: 3, b: 2 }, { confirmed: true, isFinal: true }));
    expect([...root.querySelectorAll('button')].some((b) => /Undo/.test(b.textContent))).toBe(
      false,
    );
  });
  it('a rest is a brewer sitting a round out: no counter, no Confirm', () => {
    const { root } = mount({
      id: 'm4',
      round: 2,
      position: 4,
      type: 'rest',
      brewerIds: ['c'],
      counts: {},
      revoteCounts: {},
      judgeVote: null,
      confirmed: false,
    });
    expect(root.textContent).toContain('rests this round');
    expect(root.querySelector('button')).toBeNull();
  });
  it('speaks a long name in full to a screen reader', () => {
    const { root } = mount(triad({}));
    expect(root.querySelector('[data-cup="c"]').getAttribute('aria-label')).toContain(
      'Nur Aisyah Binti Mohd Zulkifli',
    );
  });

  describe('one brewer absent from this match', () => {
    const btn = (root, text) =>
      [...root.querySelectorAll('button')].find((b) => b.textContent === text);
    it('offers "didn\'t come" on a fresh group of three, and asks the screen to mark that brewer', () => {
      const { root, h } = mount(triad({}));
      btn(root, "Eko didn't come").click();
      expect(h.markAbsent).toHaveBeenCalledWith('b', true);
    });
    it('is not offered once a vote is in, on a Final or on a confirmed match', () => {
      for (const m of [
        triad({ a: 1 }),
        triad({}, { isFinal: true }),
        triad({ a: 2 }, { confirmed: true }),
      ]) {
        expect(mount(m).root.textContent).not.toContain("didn't come");
      }
    });
    it('a marked match is a two-brewer match: two cups, the absent brewer named with 0 points, and a way back', () => {
      const { root, h } = mount(triad({}, { absentId: 'c' }));
      expect(root.querySelectorAll('.liga-vote-cup, [data-cup]').length).toBe(2);
      expect(root.textContent).toContain('did not come to this match: 0 points');
      expect(root.textContent).toContain('2 of 2 votes in'.replace('2 of', '0 of'));
      btn(root, 'Nur A. is here after all').click();
      expect(h.markAbsent).toHaveBeenCalledWith('c', false);
    });
    it('a marked match cannot be put back once a vote is recorded', () => {
      const { root } = mount(triad({ a: 1 }, { absentId: 'c' }));
      expect(root.textContent).not.toContain('is here after all');
    });
  });

  it("the 'didn't come' buttons stack one per row, each with the whole sentence (never a clipped column)", () => {
    const { root } = mount(triad({}));
    const rows = root.querySelectorAll('.liga-absent-row .liga-pick');
    expect(rows).toHaveLength(3);
    expect(root.querySelector('.liga-absent .liga-cols')).toBeNull();
    expect([...rows].map((b) => b.textContent)).toEqual([
      "Dewi didn't come",
      "Eko didn't come",
      "Nur A. didn't come",
    ]);
  });
  it('a vote tap passes the running total to the screen', () => {
    const { h, root } = mount(triad({ a: 1 }));
    root.querySelector('[data-cup="b"]').click();
    expect(h.setVotes).toHaveBeenCalledWith('first', 'b', 1, { total: 2, need: 3, what: 'votes' });
  });
});
