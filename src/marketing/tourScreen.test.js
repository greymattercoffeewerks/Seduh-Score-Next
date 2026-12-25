import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BTC_BOARD, LEAGUE_BOARD, btcBoardTotals, leagueTable } from './formatStages.js';
import { mountTourScreen } from './tourScreen.js';
import {
  FORMATS,
  countLine,
  onTheWay,
  pickerFormats,
  COMPARE_ROWS,
  publicFormats,
  waysToPlay,
} from './tourFormats.js';

const clone = () => structuredClone(FORMATS);
const byId = (list, id) => list.find((f) => f.id === id);

// A made-up live format, with the copy a live format needs and no media of its own.
const extraLive = () => ({
  id: 'extra-live',
  name: 'Extra Live',
  kind: 'Teams',
  status: 'live',
  public: true,
  icon: 'bracket',
  description: 'A format added later.',
  section: { kicker: 'Later', copy: 'Added by one list entry.', gets: ['One thing'] },
  compare: {
    who: 'Somebody',
    won: 'Somehow',
    shape: 'Some shape',
    screen: 'Some screen',
    goodFor: 'Something',
  },
  modes: [],
});

const extraPlanned = () => ({
  id: 'extra-planned',
  name: 'Extra Planned',
  kind: 'League',
  status: 'planned',
  public: true,
  icon: 'league',
  description: 'A planned format added later.',
  modes: [],
});

describe('mountTourScreen', () => {
  let root;
  const mount = (formats) => {
    mountTourScreen(root, formats ? { formats } : undefined);
    return root;
  };
  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
  });

  it('links Cup Taster to the organiser console with three cups to try', () => {
    mount();
    expect(root.querySelector('#cup-taster')).not.toBeNull();
    const cupLink = root.querySelector('#cup-taster .tour-primary-link');
    expect(cupLink.getAttribute('href')).toBe('/app/#/events');
    expect(cupLink.textContent).toContain('Open Cup Taster');
    // The cups are a real control, so (unlike the two illustrations) they are not hidden from assistive tech.
    const stage = root.querySelector('#cup-taster .tour-stage');
    expect(stage.hasAttribute('aria-hidden')).toBe(false);
    const cups = [...stage.querySelectorAll('button')];
    const says = stage.querySelector('[role="status"]');
    expect(cups.map((c) => c.getAttribute('aria-label'))).toEqual(['Cup 1', 'Cup 2', 'Cup 3']);
    cups[0].click();
    expect(says.textContent).toMatch(/^Not that one/);
    expect(cups[0].getAttribute('aria-pressed')).toBe('true');
    cups[1].click();
    expect(says.textContent).toMatch(/^That’s the one/);
    expect(cups.map((c) => c.getAttribute('aria-pressed'))).toEqual(['false', 'true', 'false']);
    expect(stage.querySelectorAll('.is-right')).toHaveLength(1);
  });

  it('lists BTC as live too, with an aria-hidden illustration board and no fabricated photo', () => {
    mount();
    const btcSection = root.querySelector('#btc');
    expect(btcSection).not.toBeNull();
    expect(btcSection.querySelector('h2').textContent).toBe('BTC');
    const btcLink = btcSection.querySelector('.tour-primary-link');
    expect(btcLink.getAttribute('href')).toBe('/app/#/events');
    expect(btcLink.textContent).toContain('Open BTC');
    // No <img>: BTC has no real event photography, so the section must not imply a photo it doesn't have.
    expect(btcSection.querySelector('img')).toBeNull();
    const board = btcSection.querySelector('.tour-stage');
    expect(board.getAttribute('aria-hidden')).toBe('true');
    expect(board.textContent).toContain('Sample');
  });

  it('describes BTC as rounds, a cut to the top 8 and a knockout, not the old round-robin bracket', () => {
    mount();
    const text = root.querySelector('#btc .tour-copy').textContent;
    expect(text).toMatch(/preliminary rounds/i);
    expect(text).toMatch(/top 8/);
    expect(text).toMatch(/knockout/i);
    expect(text).not.toMatch(/round-robin|quarterfinal/i);
  });

  it('draws the BTC board from real token scoring: three tokens a cup, +5 more tokens, +2 fastest', () => {
    expect(BTC_BOARD.cups).toHaveLength(15);
    for (const [a, b] of BTC_BOARD.cups) expect(a + b).toBe(3);
    const { tokens, total } = btcBoardTotals();
    expect(tokens).toEqual([26, 19]);
    expect(total).toEqual([31, 21]);
    mount();
    const board = root.querySelector('#btc .tour-stage');
    // No IntersectionObserver here, so the stage stays in its finished state.
    expect([...board.querySelectorAll('.tour-team-score')].map((n) => n.textContent)).toEqual([
      '31',
      '21',
    ]);
    expect(board.querySelectorAll('.tour-tokens-cup')).toHaveLength(15);
    expect(board.querySelectorAll('.tour-token-a')).toHaveLength(tokens[0]);
    expect(board.querySelectorAll('.tour-token-b')).toHaveLength(tokens[1]);
    expect(board.textContent).toContain('+5');
    expect(board.textContent).toContain('+2');
  });

  it('lists Throwdown as live with an illustration bracket, no photo and no redemption claim', () => {
    mount();
    const section = root.querySelector('#throwdown');
    expect(section).not.toBeNull();
    expect(section.querySelector('h2').textContent).toBe('Throwdown');
    const link = section.querySelector('.tour-primary-link');
    expect(link.getAttribute('href')).toBe('/app/#/events');
    expect(link.textContent).toContain('Open Throwdown');
    expect(section.querySelector('img')).toBeNull();
    const board = section.querySelector('.tour-stage');
    expect(board.getAttribute('aria-hidden')).toBe('true');
    expect(board.textContent).toContain('Sample');
    // Redemption and revival are not built: the section may only name them as coming later.
    expect(section.querySelector('.tour-copy').textContent).not.toMatch(/redemption|revival/i);
    expect(section.querySelector('.tour-gets').textContent).not.toMatch(/redemption|revival/i);
    expect(section.querySelector('.tour-note').textContent).toMatch(/later/i);
  });

  it('draws the Liga Seduh table from real league rules: nobody meets twice, 3/1/0, a clear top three', () => {
    const met = new Set();
    for (const round of LEAGUE_BOARD.rounds) {
      expect(round.flat().sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
      for (const [a, b, c] of round)
        for (const pair of [
          [a, b],
          [a, c],
          [b, c],
        ]) {
          const key = pair.sort().join('-');
          expect(met.has(key)).toBe(false);
          met.add(key);
        }
    }
    const table = leagueTable(3);
    expect(table.map((r) => r.points)).toEqual([9, 7, 5, 4, 4, 4, 2, 1, 0]);
    mount();
    const section = root.querySelector('#liga-seduh');
    expect(section.querySelector('h2').textContent).toBe('Liga Seduh');
    expect(section.querySelector('.tour-primary-link').getAttribute('href')).toBe('/app/#/events');
    // In a round the brewers vote (resolveMatch.js: three voters); judges only join them in the Final.
    expect(section.querySelector('.tour-copy').textContent).toMatch(/The brewers vote blind/);
    const board = section.querySelector('.tour-stage');
    expect(board.getAttribute('aria-hidden')).toBe('true');
    expect(board.textContent).toContain('Sample');
    // Finished state: three brewers above the cut, the rest out, leader in first place.
    const rows = [...board.querySelectorAll('.tour-league-row')];
    expect(rows.filter((r) => !r.classList.contains('is-out'))).toHaveLength(3);
    const leader = rows.find((r) => r.style.getPropertyValue('--place') === '0');
    expect(leader.textContent).toBe('Omar9');
  });

  it('opens on the green band with the picker in it', () => {
    mount();
    const band = root.querySelector('.site-band');
    expect(band.getAttribute('data-surface')).toBe('field');
    expect(band.querySelector('h1').textContent).toBe('A better way to run the floor.');
    expect(band.querySelectorAll('.tour-pick .format-shape')).toHaveLength(4);
  });

  it('finishes with all four Community tools and the hub', () => {
    mount();
    const links = [...root.querySelectorAll('#community a')].map((link) =>
      link.getAttribute('href'),
    );
    expect(links).toEqual([
      '/tools/timer/',
      '/tools/brew-planner/',
      '/tools/random-selector/',
      '/guess-the-bean/',
      '/community/',
    ]);
    expect(root.querySelector('.public-header-link-active').textContent).toBe('Formats');
    expect(root.querySelector('.public-header-live')).toBeNull();
    expect(root.querySelector('.public-footer-link').getAttribute('href')).toBe('/community/');
  });

  it('compares one column per live format, and names the format on every value for the stacked phone layout', () => {
    mount();
    const wrapper = root.querySelector('.tour-compare');
    const labels = [...wrapper.querySelectorAll('tbody tr:first-child td')].map(
      (td) => td.dataset.label,
    );
    expect(labels).toEqual(['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh']);
    // Written out, because a row laid out as a block loses the browser's own table roles.
    expect(wrapper.querySelector('table').getAttribute('role')).toBe('table');
    expect(wrapper.querySelectorAll('[role="cell"]')).toHaveLength(4 * (COMPARE_ROWS.length + 1));
    const heads = [...wrapper.querySelectorAll('thead th')].map(
      (th) => th.querySelector('.tour-col-name')?.textContent ?? th.textContent,
    );
    expect(heads).toEqual(['At a glance', 'Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh']);
    // "In a line" plus one row per comparison row.
    expect(wrapper.querySelectorAll('tbody tr')).toHaveLength(COMPARE_ROWS.length + 1);
    for (const row of wrapper.querySelectorAll('tbody tr'))
      expect(row.querySelectorAll('td')).toHaveLength(4);
  });

  it('says what is shared by every format, without claims that do not hold for all four', () => {
    mount();
    const titles = [...root.querySelectorAll('.tour-shared h3')].map((h) => h.textContent);
    expect(titles).toEqual([
      'Audience screens',
      'Patchy Wi-Fi is fine',
      'Test events look like tests',
      'A team at the table',
    ]);
    // Only BTC exports CSV, only BTC has the cut: neither may appear in the all-formats strip.
    expect(root.querySelector('.tour-shared').textContent).not.toMatch(/csv|the cut|bracket/i);
  });
});

describe('the format picker is driven by one list', () => {
  let root;
  const mount = (formats) => {
    mountTourScreen(root, formats ? { formats } : undefined);
  };
  const pickerNames = () =>
    [...root.querySelectorAll('.tour-pick-name')].map((node) => node.textContent);

  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
  });

  it('shows one card per public format, each live one linking to its section', () => {
    mount();
    expect(pickerNames()).toEqual(['Cup Taster', 'BTC', 'Throwdown', 'Liga Seduh']);
    const links = [...root.querySelectorAll('.tour-pick')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['#cup-taster', '#btc', '#throwdown', '#liga-seduh']);
    expect(root.querySelector('.tour-picker').getAttribute('aria-label')).toBe('Formats');
  });

  it('orders live, then testing, then planned, whatever order the list is in', () => {
    const list = clone();
    list.unshift({ ...extraPlanned(), id: 'p1', name: 'Planned First' });
    list.push({ ...extraPlanned(), id: 't1', name: 'Testing Last', status: 'testing' });
    expect(pickerFormats(list).map((f) => f.name)).toEqual([
      'Cup Taster',
      'BTC',
      'Throwdown',
      'Liga Seduh',
      'Testing Last',
      'Planned First',
    ]);
  });

  it('an extra list entry adds a picker card, wrapping in an auto-fill grid', () => {
    const list = clone();
    list.push(extraPlanned());
    mount(list);
    expect(pickerNames()).toEqual([
      'Cup Taster',
      'BTC',
      'Throwdown',
      'Liga Seduh',
      'Extra Planned',
    ]);
  });

  it('an extra LIVE entry also gets a section, a table column and the count in words', () => {
    const list = clone();
    list.splice(3, 0, extraLive());
    mount(list);
    expect(root.querySelector('#extra-live h2').textContent).toBe('Extra Live');
    expect(root.querySelector('#extra-live img')).toBeNull();
    expect(root.querySelector('.tour-pick[data-format="extra-live"]').getAttribute('href')).toBe(
      '#extra-live',
    );
    const heads = [...root.querySelectorAll('.tour-table thead th')].map(
      (th) => th.querySelector('.tour-col-name')?.textContent ?? th.textContent,
    );
    expect(heads).toContain('Extra Live');
    expect(root.querySelector('.site-band-intro').textContent).toMatch(/^Five live/);
  });

  it('the BTC tie rule awards no +5 to either team', () => {
    expect(
      btcBoardTotals({
        cups: [
          [2, 1],
          [1, 2],
        ],
        moreTokensBonus: 5,
        fastestBonus: 2,
        fastestTeam: 0,
      }),
    ).toEqual({ tokens: [3, 3], total: [5, 3], moreTokens: -1 });
  });

  it('computes the count line from the list', () => {
    expect(countLine(FORMATS)).toBe('4 live · 1 mode in testing');
    mount();
    expect(root.querySelector('.tour-tally').textContent).toBe('4 live · 1 mode in testing');
    const list = clone();
    list.push(extraPlanned(), { ...extraPlanned(), id: 'x2', status: 'testing' });
    byId(list, 'cup-taster').modes.push({
      id: 'm3',
      name: 'Third',
      status: 'testing',
      public: true,
      description: 'd',
    });
    expect(countLine(list)).toBe('4 live · 1 format in testing · 2 modes in testing · 1 planned');
  });

  it("shows a format's public modes, a testing one with its status in words", () => {
    mount();
    expect(
      root.querySelector('.tour-pick[data-format="cup-taster"] .tour-pick-modes').textContent,
    ).toBe('Classic, Spoons Out! (in testing)');
    expect(root.querySelector('.tour-pick[data-format="btc"] .tour-pick-modes')).toBeNull();
    // Live formats say nothing about their state; only a planned one does.
    expect(root.querySelector('.tour-pick-state')).toBeNull();
    const list = clone();
    list.push(extraPlanned());
    mount(list);
    expect(
      root.querySelector('.tour-pick[data-format="extra-planned"] .tour-pick-state').textContent,
    ).toBe('Planned');
  });

  it('public: false hides a format everywhere: picker, table, section, count and the pipeline', () => {
    const list = clone();
    byId(list, 'btc').public = false;
    byId(list, 'liga-seduh').public = false;
    mount(list);
    expect(pickerNames()).toEqual(['Cup Taster', 'Throwdown']);
    expect(root.querySelector('#btc')).toBeNull();
    expect(
      [...root.querySelectorAll('.tour-table thead th')].map(
        (t) => t.querySelector('.tour-col-name')?.textContent ?? t.textContent,
      ),
    ).toEqual(['At a glance', 'Cup Taster', 'Throwdown']);
    expect(root.textContent).not.toContain('Liga Seduh');
    expect(root.querySelector('.site-band-intro').textContent).toMatch(/^Two live/);
    expect(countLine(list)).toBe('2 live · 1 mode in testing');
    expect(publicFormats(list).map((f) => f.id)).toEqual(['cup-taster', 'throwdown']);
  });

  it('public: false on a mode hides it from the chips, Ways to play and On the way', () => {
    const list = clone();
    byId(list, 'cup-taster').modes[1].public = false;
    mount(list);
    expect(root.textContent).not.toContain('Spoons Out!');
    // one public mode left: no "Ways to play" list either
    expect(root.querySelector('.tour-modes')).toBeNull();
    expect(countLine(list)).toBe('4 live');
    expect(onTheWay(list)).toEqual([]);
  });

  it('hides everything on the way when nothing is left to come', () => {
    const list = clone();
    byId(list, 'cup-taster').modes[1].public = false;
    mount(list);
    expect(root.querySelector('#next')).toBeNull();
  });
});

describe('ways to play and the On the way pipeline', () => {
  let root;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
  });

  it('lists Ways to play only for a format with two or more public modes', () => {
    mountTourScreen(root);
    expect(root.querySelectorAll('.tour-modes')).toHaveLength(1);
    expect(root.querySelector('#cup-taster .tour-modes')).not.toBeNull();
    expect(root.querySelector('#btc .tour-modes')).toBeNull();
    expect(root.querySelector('#throwdown .tour-modes')).toBeNull();
    const modes = [...root.querySelectorAll('#cup-taster .tour-mode')];
    expect(modes.map((m) => m.querySelector('b').textContent)).toEqual(['Classic', 'Spoons Out!']);
    expect(modes.map((m) => m.querySelector('.tour-mode-state').textContent)).toEqual([
      'Live',
      'In testing',
    ]);
  });

  it('a mode on another format gets a list once it has two modes, and not before', () => {
    const list = clone();
    const btc = byId(list, 'btc');
    const mode = (id) => ({ id, name: id, status: 'live', public: true, description: 'd' });
    btc.modes = [mode('one')];
    expect(waysToPlay(btc)).toEqual([]);
    mountTourScreen(root, { formats: list });
    expect(root.querySelector('#btc .tour-modes')).toBeNull();
    btc.modes.push(mode('two'));
    mountTourScreen(root, { formats: list });
    expect(root.querySelector('#btc .tour-modes')).not.toBeNull();
  });

  it('shows Spoons Out! as a Cup Taster mode In testing, and no planned format', () => {
    mountTourScreen(root);
    const rows = [...root.querySelectorAll('.tour-next')];
    expect(rows.map((r) => r.querySelector('h3').textContent)).toEqual(['Spoons Out!']);
    expect(rows[0].querySelector('.tour-family').textContent).toBe('Cup Taster mode');
    expect(rows[0].querySelector('.tour-next-state').textContent).toBe('In testing');
    // Spoons Out! rules are not all locked: the row carries exactly the approved text, nothing added.
    expect(rows[0].querySelector('.tour-next-text').textContent).toBe(
      byId(FORMATS, 'cup-taster').modes[1].nextText,
    );
    expect(root.querySelector('#next').getAttribute('aria-labelledby')).toBe('next-title');
  });

  it('keeps the live formats out of the pipeline: they are live', () => {
    mountTourScreen(root);
    const text = root.querySelector('#next').textContent;
    expect(text).not.toContain('BTC');
    expect(text).not.toContain('Throwdown');
    expect(text).not.toContain('Liga Seduh');
  });

  it('every non-live public format or mode is a pipeline row, testing before planned', () => {
    const list = clone();
    list.push({ ...extraPlanned(), id: 'x', name: 'Zed', status: 'testing' });
    expect(onTheWay(list).map((r) => [r.name, r.status])).toEqual([
      ['Spoons Out!', 'testing'],
      ['Zed', 'testing'],
    ]);
  });
});

describe('comparison search', () => {
  it('narrows the comparison rows and restores them when cleared', () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    mountTourScreen(root);
    const input = root.querySelector('.tour-compare .table-search-input');
    expect(input).not.toBeNull();
    const rows = [...root.querySelectorAll('.tour-compare [data-search-row]')];
    expect(rows.length).toBeGreaterThan(1);
    input.value = rows[0].querySelector('th').textContent;
    input.dispatchEvent(new Event('input'));
    expect(rows[0].hidden).toBe(false);
    expect(rows.some((r) => r.hidden)).toBe(true);
    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(rows.every((r) => !r.hidden)).toBe(true);
  });
});

describe('kind filter', () => {
  it('hides the other kinds of format, in the picker and the comparison table, and All brings them back', () => {
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    mountTourScreen(root);
    const chips = [...root.querySelectorAll('.filter-option')];
    expect(chips.map((c) => c.textContent)).toEqual([
      'All',
      'Individual',
      'Teams',
      '1v1',
      'League',
    ]);
    chips[2].click(); // Teams
    const visibleCols = [
      ...root.querySelectorAll('.tour-table thead th:not([data-chip-hidden]) .tour-col-name'),
    ].map((n) => n.textContent);
    expect(visibleCols).toEqual(['BTC']);
    expect(
      [...root.querySelectorAll('.tour-pick:not([data-chip-hidden])')].map((a) => a.dataset.format),
    ).toEqual(['btc']);
    chips[0].click();
    expect(root.querySelectorAll('[data-chip-hidden]')).toHaveLength(0);
  });
});

describe('the stages play once when they come into view', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts the team match from zero and lands on the derived totals; reduced motion shows them at once', () => {
    vi.useFakeTimers();
    const watching = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback) {
          this.callback = callback;
        }
        observe(node) {
          watching.push({ node, enter: () => this.callback([{ isIntersecting: true }]) });
        }
        disconnect() {}
      },
    );
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    const root = document.createElement('div');
    mountTourScreen(root);
    const scores = () => [...root.querySelectorAll('.tour-team-score')].map((n) => n.textContent);
    expect(scores()).toEqual(['0', '0']);
    watching.find(({ node }) => node.classList.contains('tour-stage-team')).enter();
    vi.advanceTimersByTime(5000);
    expect(scores()).toEqual(btcBoardTotals().total.map(String));
    expect(root.querySelectorAll('.tour-tokens-cup.is-waiting')).toHaveLength(0);

    watching.length = 0;
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    mountTourScreen(root);
    expect(scores()).toEqual(['31', '21']);
    expect(watching).toHaveLength(0);
  });
});
