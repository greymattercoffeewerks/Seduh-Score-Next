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
  setBrought: vi.fn(),
  toggleBrought: vi.fn(),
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

  describe('what they brought', () => {
    const boxes = (root) => [...root.querySelectorAll('.liga-brought-input')];
    const change = (box, value) => {
      box.value = value;
      box.dispatchEvent(new Event('change', { bubbles: true }));
    };

    it('offers one brewer box and one filter box per brewer, labelled with their name', () => {
      const { root } = mount(triad({ b: 2 }));
      const labels = boxes(root).map((b) => b.getAttribute('aria-label'));
      expect(labels).toEqual([
        'Dewi: brewer',
        'Dewi: filter',
        'Eko: brewer',
        'Eko: filter',
        'Nur Aisyah Binti Mohd Zulkifli: brewer',
        'Nur Aisyah Binti Mohd Zulkifli: filter',
      ]);
      expect(boxes(root).every((b) => b.maxLength === 40)).toBe(true);
    });
    it('saves the cleaned text when a box is left, and anything goes (not limited to suggestions)', () => {
      const { root, h } = mount(triad({ b: 2 }));
      change(boxes(root)[0], '  Grandma’s   tin kettle ');
      expect(h.setBrought).toHaveBeenCalledWith('a', 'Grandma’s tin kettle', null);
    });
    it('sends both boxes of that brewer, so one change never wipes the other', () => {
      const { root, h } = mount(
        triad({ b: 2 }, { devices: { a: 'UFO' }, filters: { a: 'Abaca' } }),
      );
      change(boxes(root)[1], 'Paper');
      expect(h.setBrought).toHaveBeenCalledWith('a', 'UFO', 'Paper');
    });
    it('does not save when nothing changed, and a blank clears the note', () => {
      const { root, h } = mount(triad({ b: 2 }, { devices: { a: 'UFO' } }));
      change(boxes(root)[0], ' UFO ');
      expect(h.setBrought).not.toHaveBeenCalled();
      change(boxes(root)[0], '   ');
      expect(h.setBrought).toHaveBeenCalledWith('a', null, null);
    });
    it('typing alone saves nothing (a redraw would cost the caret); the draft is kept for the next redraw', () => {
      const drafts = new Map();
      const { root, h } = mount(triad({ b: 2 }), { broughtDrafts: drafts });
      const box = boxes(root)[0];
      box.value = 'UF';
      box.dispatchEvent(new Event('input', { bubbles: true }));
      expect(h.setBrought).not.toHaveBeenCalled();
      const again = mount(triad({ b: 2 }), { broughtDrafts: drafts });
      expect(boxes(again.root)[0].value).toBe('UF');
    });
    it('is allowed after the match is confirmed: a note never touches a vote or a point', () => {
      const { root, h } = mount(triad({ b: 2, a: 1 }, { confirmed: true }));
      change(boxes(root)[2], 'AeroPress');
      expect(h.setBrought).toHaveBeenCalledWith('b', 'AeroPress', null);
    });
    it('skips a brewer who did not come, a rest, and a walkover', () => {
      const away = mount(triad({ b: 1, a: 1 }, { absentId: 'c' }));
      expect(boxes(away.root)).toHaveLength(4);
      const rest = mount({ ...triad({}), type: 'rest', brewerIds: ['a'] });
      expect(boxes(rest.root)).toHaveLength(0);
      const walk = mount({ ...triad({}), type: 'walkover', brewerIds: ['a', 'b'] });
      expect(boxes(walk.root)).toHaveLength(0);
    });
    it('is absent where the screen offers no way to save it (the plan does not include it)', () => {
      const h = handlers();
      delete h.setBrought;
      const root = renderMatchCard(triad({ b: 2 }), { nameOf, handlers: h });
      expect(root.querySelector('.liga-brought')).toBeNull();
    });
    it('keeps its open or closed state, and reports a toggle', () => {
      const { root, h } = mount(triad({ b: 2 }), { broughtOpen: true });
      const d = root.querySelector('.liga-brought');
      expect(d.open).toBe(true);
      d.open = false;
      d.dispatchEvent(new Event('toggle'));
      expect(h.toggleBrought).toHaveBeenCalledWith(false);
    });
    it('summary says how many are noted', () => {
      const { root } = mount(triad({ b: 2 }, { devices: { a: 'UFO', b: 'V60' } }));
      expect(root.querySelector('.liga-brought-summary').textContent).toBe(
        'What did they bring? 2 of 3 noted',
      );
    });
    it('shows the 40-character limit as the box fills, so a cut is never silent', () => {
      const { root } = mount(triad({ b: 2 }));
      const box = boxes(root)[0];
      const hint = () => box.closest('.form-field').querySelector('.liga-brought-hint');
      expect(hint().textContent).toBe('');
      box.value = 'x'.repeat(36);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      expect(hint().textContent).toBe('36 of 40');
      box.value = 'x'.repeat(40);
      box.dispatchEvent(new Event('input', { bubbles: true }));
      expect(hint().textContent).toBe('40 of 40: that is the limit');
      expect(hint().getAttribute('aria-live')).toBe('polite');
    });
  });
});
