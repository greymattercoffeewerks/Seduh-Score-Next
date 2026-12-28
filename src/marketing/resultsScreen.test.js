import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountResultsScreen } from './resultsScreen.js';
import { DEFAULT_LOAD_TIMEOUT_MS } from '../core/timeout.js';

function fakeClient(response) {
  return {
    from() {
      const builder = {
        select: () => builder,
        order: () => builder,
        then: (resolve, reject) => Promise.resolve(response).then(resolve, reject),
      };
      return builder;
    },
  };
}

function samplePayload(overrides = {}) {
  return {
    format: 'cup_taster',
    eventName: 'Jakarta Cup Tasters #09',
    city: 'Jakarta',
    venue: 'Ambang Coffee Lab',
    eventDate: '2026-09-14',
    competitors: 60,
    rounds: 3,
    winningTimeSecs: 102,
    podium: [
      { rank: 1, name: 'Raka Pradana', cafe: 'Kedai Runduk', correct: 7, total: 8 },
      { rank: 2, name: 'Nadine Putri', cafe: 'Ambang Coffee Lab', correct: 7, total: 8 },
    ],
    ...overrides,
  };
}

describe('mountResultsScreen', () => {
  let root;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.replaceChildren(root);
    // jsdom has no matchMedia; "reduced motion" keeps every moment still.
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
  });

  it('offers the archive search from six archive rows and not below that', async () => {
    const rowsOf = (n) =>
      Array.from({ length: n + 1 }, (_, i) => ({
        event_id: `e${i}`,
        payload: samplePayload({ eventName: `Event ${i}` }),
        published_at: '2026-08-01T00:00:00Z',
      }));
    // One row is the "Latest result" feature, so n + 1 rows leaves n in the archive.
    await mountResultsScreen(root, { client: fakeClient({ data: rowsOf(5) }) });
    expect(root.querySelector('.table-search')).toBeNull();
    await mountResultsScreen(root, { client: fakeClient({ data: rowsOf(6) }) });
    expect(root.querySelector('.table-search input')).not.toBeNull();
  });

  it('turns earlier podium events into cards that open the results sheet, and leaves out stubs', async () => {
    const data = [
      {
        event_id: 'new',
        payload: samplePayload({ eventName: 'Newest' }),
        published_at: '2026-09-01T00:00:00Z',
      },
      {
        event_id: 'old/1',
        payload: samplePayload({ eventName: 'Older' }),
        published_at: '2026-08-01T00:00:00Z',
      },
      {
        event_id: 'stub',
        payload: { format: 'cup_taster', eventName: 'Named only', listing: 'named_only' },
        published_at: '2026-07-01T00:00:00Z',
      },
    ];
    await mountResultsScreen(root, { client: fakeClient({ data }) });
    const cards = [...root.querySelectorAll('.results-earlier-card')];
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('href')).toBe('/results/?sheet=old%2F1');
    expect(cards[0].textContent).toContain('Raka Pradana');
  });

  it('labels a reported archive entry without a podium and shows the stamped source', async () => {
    const payload = {
      format: 'results_only',
      source: 'organiser_reported',
      event_name: 'Blending Open',
      org_name: 'Riverbend',
      placings: [{ place: 1, name: 'Ari' }],
    };
    await mountResultsScreen(root, { client: fakeClient({ data: [{ event_id: 'r', payload }] }) });
    const row = root.querySelector('.results-archive-row');
    expect(row.textContent).toMatch(/Blending Open.*Organiser-reported.*Riverbend.*Ari/);
    expect(row.textContent).not.toContain('Verified');
  });

  it('renders the hero stats, the latest result, and the archive table from real published rows', async () => {
    // Three rows, deliberately varied so the derivation logic can't be
    // faked by a simpler formula that happens to agree with the fixture —
    // found in review (test-auditor): the original two-row fixture gave
    // every event the same `competitors` count and every event a distinct
    // city, so a bug that used `events.length * events[0].competitors`
    // instead of a real per-event sum, or `events.length` instead of a real
    // distinct-city count, would have passed identically.
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({ competitors: 60 }),
        published_at: '2026-09-16T00:00:00Z',
      },
      {
        event_id: 'ev2',
        payload: samplePayload({
          eventName: 'Bandung Coffee Week',
          city: 'Bandung',
          eventDate: '2026-08-31',
          competitors: 45,
          podium: [
            {
              rank: 1,
              name: 'Salsa Anindita',
              cafe: 'Serumpun Coffee House',
              correct: 6,
              total: 6,
            },
          ],
        }),
        published_at: '2026-08-30T00:00:00Z',
      },
      {
        event_id: 'ev3',
        payload: samplePayload({
          eventName: 'Jakarta Youth Cup',
          city: 'Jakarta', // same city as ev1 — proves dedup, not a raw count
          eventDate: null, // proves the archive date column falls back cleanly
          competitors: 20,
          podium: [{ rank: 1, name: 'Fajar Nugroho', cafe: null, correct: 5, total: 6 }],
        }),
        published_at: '2026-08-01T00:00:00Z',
      },
      {
        event_id: 'ev4',
        payload: samplePayload({
          eventName: 'Pop-Up Cupping',
          city: null, // proves the dedup's own filter(Boolean), not just its Set — found in review (test-auditor)
          competitors: 15,
          podium: [{ rank: 1, name: 'Wira Setiawan', cafe: null, correct: 4, total: 6 }],
        }),
        published_at: '2026-07-15T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });

    expect(root.querySelector('#results-title').textContent).toContain('Every table tells a');
    // 4 events, 60+45+20+15 = 140 competitors (a real per-event sum, not
    // events.length * one event's count), still only 2 distinct cities
    // (Jakarta shared by ev1/ev3, ev4's null city excluded — not counted as
    // its own "city," and not inflating the count to 3).
    expect(root.querySelector('.results-totals').textContent).toBe(
      '4 competitions, 140 competitor results, 2 cities so far',
    );

    expect(root.querySelector('#latest-title').textContent).toBe('Latest: Jakarta Cup Tasters #09');
    expect(root.querySelector('.results-latest-meta').textContent).toMatch(/^Cup Taster, /);
    // The latest winner is in the green band, under the page's name, and only the winner has the gold line.
    expect(root.querySelector('.site-band .results-latest')).not.toBeNull();
    const lines = [...root.querySelectorAll('.results-podium-row')].map((li) => [
      li.querySelector('.results-podium-rank').textContent,
      li.querySelector('.win-line') !== null,
    ]);
    expect(lines).toEqual([
      ['1st', true],
      ['2nd', false],
    ]);
    expect(root.textContent).toContain('Raka Pradana');
    expect(root.textContent).toContain('Kedai Runduk');

    // The latest event doesn't repeat as the first archive row, and the
    // archive's own row content (not just the name) is real.
    const archiveRows = [...root.querySelectorAll('.results-archive-row')];
    expect(
      archiveRows.map((row) => row.querySelector('.results-archive-name').textContent),
    ).toEqual(['Bandung Coffee Week', 'Jakarta Youth Cup', 'Pop-Up Cupping']);
    const bandungRow = archiveRows[0];
    expect(bandungRow.querySelector('.results-archive-winner').textContent).toBe('Salsa Anindita');
    expect(bandungRow.querySelector('.results-archive-result').textContent).toContain('6/6');
    expect(bandungRow.textContent).toContain('Bandung');

    // "How this was scored": the latest event's disclosure sits under its card; every archived
    // event's sits in a list BELOW the table (prose must reflow at 360px, and a full-width row
    // per event would break the table's semantics), each named after its own event. Each event
    // still has exactly one plain row in the table.
    expect(root.querySelector('.results-details .results-record summary').textContent).toBe(
      'How “Jakarta Cup Tasters #09” was scored',
    );
    // Each podium event's disclosure lives in its own hidden details row inside the table (one <tbody> per event),
    // opened by the row's own "Details" button; one plain row per event stays in the table.
    expect(root.querySelectorAll('.results-archive-row')).toHaveLength(3);
    expect(root.querySelectorAll('.results-archive-detail')).toHaveLength(3);
    expect(
      [...root.querySelectorAll('.results-archive-detail .results-record summary')].map(
        (summary) => summary.textContent,
      ),
    ).toEqual([
      'How “Bandung Coffee Week” was scored',
      'How “Jakarta Youth Cup” was scored',
      'How “Pop-Up Cupping” was scored',
    ]);
    expect([...root.querySelectorAll('.results-archive-detail')].every((r) => r.hidden)).toBe(true);
    const toggle = root.querySelector('.results-archive-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const opened = document.getElementById(toggle.getAttribute('aria-controls'));
    expect(opened.hidden).toBe(false);
    expect(opened.querySelector('.results-sheet-link').getAttribute('href')).toBe(
      '/results/?sheet=ev2',
    );
    toggle.click();
    expect(opened.hidden).toBe(true);

    // ev3 has no eventDate — the archive date column falls back to an
    // em dash rather than throwing (formatDate(null) would crash).
    const jakartaYouthRow = archiveRows[1];
    expect(jakartaYouthRow.querySelector('.results-archive-date').textContent).toBe('—');

    // ev4 has no city — the archive location column falls back to an em
    // dash rather than showing a blank cell.
    const popUpRow = archiveRows[2];
    expect(popUpRow.querySelectorAll('td')[2].textContent).toBe('—');
  });

  it('does not crash when the latest event has no eventDate — formatDate(null) is never called unconditionally', async () => {
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({ eventDate: null }),
        published_at: '2026-09-16T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelector('#latest-title')).not.toBeNull();
    // No date segment, but the format and city are still shown, with no stray separator.
    expect(root.querySelector('.results-latest-meta').textContent).toBe('Cup Taster, Jakarta');
  });

  it('a Throwdown result draws no winning-time line, and no result ever prints NaN (the live bug)', async () => {
    const mount = async (payload) => {
      const client = fakeClient({
        data: [{ event_id: 'ev1', payload, published_at: '2026-11-27T00:00:00Z' }],
        error: null,
      });
      await mountResultsScreen(root, { client });
      return root.querySelector('.results-fact-list').textContent;
    };
    const throwdown = samplePayload({ format: 'throwdown', winningTimeSecs: undefined });
    const text = await mount(throwdown);
    expect(text).not.toMatch(/winning time|NaN/);
    expect(text).toMatch(/competitors/);
    expect(await mount(samplePayload({ winningTimeSecs: undefined }))).not.toMatch(/NaN|winning/);
    expect(await mount(samplePayload())).toMatch(/winning time/);
  });

  it('shows the organiser note as plain text on the latest result, and nothing without one', async () => {
    const mount = async (payload) => {
      const client = fakeClient({
        data: [{ event_id: 'ev1', payload, published_at: '2026-11-27T00:00:00Z' }],
        error: null,
      });
      await mountResultsScreen(root, { client });
      return root.querySelector('.results-organiser-note');
    };
    const note = await mount(samplePayload({ organiserNote: '<b>Final</b> was a 3-way.' }));
    expect(note.textContent).toBe('Note from the organisers: <b>Final</b> was a 3-way.');
    expect(note.querySelector('b')).toBeNull();
    expect(await mount(samplePayload())).toBeNull();
  });

  it('falls back to a generic label, not a crash, when a row has no format at all (e.g. published before this field existed)', async () => {
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({ format: undefined }),
        published_at: '2026-09-16T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelector('.results-latest-meta').textContent).toMatch(/^Competition, /);
  });

  it('falls back to a readable label for a format this page has no explicit name for, rather than crashing or showing a raw snake_case string', async () => {
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({ format: 'liga_seduh' }),
        published_at: '2026-09-16T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelector('.results-latest-meta').textContent).toMatch(/^Liga Seduh, /);
  });

  it('shows "BTC" for a published BTC result — regression coverage for a real bug where this key used to read "bbtc", which no real BTC event\'s format column has ever matched (BBTC is the Brunei-specific instance, not the format\'s own name)', async () => {
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({ format: 'btc' }),
        published_at: '2026-09-16T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelector('.results-latest-meta').textContent).toMatch(/^BTC, /);
  });

  it('skips an archive row entirely (not a crash) for a published event with an empty podium', async () => {
    const rows = [
      { event_id: 'ev1', payload: samplePayload(), published_at: '2026-09-16T00:00:00Z' },
      {
        event_id: 'ev2',
        payload: samplePayload({ eventName: 'No Podium Event', podium: [] }),
        published_at: '2026-08-30T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelectorAll('.results-archive-row')).toHaveLength(0);
  });

  it('omits the archive section entirely when there is only one published event — nothing to list below the feature', async () => {
    const rows = [
      { event_id: 'ev1', payload: samplePayload(), published_at: '2026-09-16T00:00:00Z' },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    expect(root.querySelector('.results-archive')).toBeNull();
    expect(root.querySelector('#latest-title')).not.toBeNull();
  });

  it('shows a genuine empty state, not a crash or an empty table, when nothing has been published yet', async () => {
    const client = fakeClient({ data: [], error: null });
    await mountResultsScreen(root, { client });
    expect(root.textContent).toContain('No results published yet');
    expect(root.querySelector('#latest-title')).toBeNull();
  });

  it('marks Results as the current page in the shared public header, and links to it', async () => {
    const client = fakeClient({ data: [], error: null });
    await mountResultsScreen(root, { client });
    const active = root.querySelector('.public-header-link-active');
    expect(active).not.toBeNull();
    expect(active.textContent).toBe('Results');
    expect(active.getAttribute('href')).toBe('/results/');
    expect(active.getAttribute('aria-current')).toBe('page');
    // The mobile panel holds a clone of every desktop link, so "active" appears twice —
    // but it must be Results both times, never another link.
    const activeLabels = [...root.querySelectorAll('.public-header-link-active')].map(
      (link) => link.textContent,
    );
    expect(activeLabels).toEqual(['Results', 'Results']);
  });

  it('links the latest result to its printable results sheet', async () => {
    const rows = [
      { event_id: 'ev1', payload: samplePayload(), published_at: '2026-09-14T10:00:00Z' },
    ];
    await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
    const link = root.querySelector('.results-latest .results-sheet-open');
    expect(link.getAttribute('href')).toBe('/results/?sheet=ev1');
    expect(link.textContent).toContain('Open results sheet');
    // A screen reader hears which event the link is for.
    expect(link.querySelector('.sr-only').textContent).toContain(samplePayload().eventName);
  });

  it('gives every archived event its own sheet link, naming the event, since the link stands apart from it', async () => {
    const rows = [
      { event_id: 'ev1', payload: samplePayload(), published_at: '2026-09-14T10:00:00Z' },
      {
        event_id: 'ev2',
        payload: samplePayload({ eventName: 'Earlier Cup' }),
        published_at: '2026-08-02T10:00:00Z',
      },
    ];
    await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
    const links = [...root.querySelectorAll('.results-archive .results-sheet-link')];
    expect(links.map((link) => [link.getAttribute('href'), link.textContent])).toEqual([
      ['/results/?sheet=ev2', 'Results sheet — Earlier Cup (print or save as PDF)'],
    ]);
  });

  it('encodes the event id in the sheet link', async () => {
    const rows = [
      { event_id: 'a b&c', payload: samplePayload(), published_at: '2026-09-14T10:00:00Z' },
    ];
    await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
    expect(root.querySelector('.results-sheet-open').getAttribute('href')).toBe(
      '/results/?sheet=a%20b%26c',
    );
  });

  it('shows an error state, not a crash, when the query fails', async () => {
    const client = fakeClient({ data: null, error: new Error('network error') });
    await mountResultsScreen(root, { client });
    expect(root.textContent).toContain('Something went wrong loading results');
  });

  it('gives the error state a page heading that names its section', async () => {
    const client = fakeClient({ data: null, error: new Error('network error') });
    await mountResultsScreen(root, { client });
    const headings = root.querySelectorAll('h1');
    expect(headings).toHaveLength(1);
    expect(headings[0].textContent).toBe('Results');
    expect(headings[0].closest('.site-band')).not.toBeNull();
  });

  it('gives the loading state a page heading before the query answers', () => {
    const pending = {
      from() {
        const builder = { select: () => builder, order: () => builder, then: () => {} };
        return builder;
      },
    };
    // Fake timers so the load timeout armed by the never-answering client cannot fire after this test ends.
    vi.useFakeTimers();
    try {
      mountResultsScreen(root, { client: pending });
      const headings = root.querySelectorAll('h1');
      expect(headings).toHaveLength(1);
      expect(headings[0].textContent).toBe('Results');
      expect(root.textContent).toContain('Loading results');
      // The outline holds the page's shape and says nothing.
      const outline = root.querySelector('.results-outline');
      expect(outline.getAttribute('aria-hidden')).toBe('true');
      expect(outline.textContent).toBe('');
      expect(outline.querySelectorAll('.results-podium-row')).toHaveLength(3);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it('omits cafe entirely for a podium finisher with none on record, rather than showing an empty label', async () => {
    const rows = [
      {
        event_id: 'ev1',
        payload: samplePayload({
          podium: [{ rank: 1, name: 'No Cafe', cafe: null, correct: 5, total: 6 }],
        }),
        published_at: '2026-09-16T00:00:00Z',
      },
    ];
    const client = fakeClient({ data: rows, error: null });
    await mountResultsScreen(root, { client });
    const podiumRow = root.querySelector('.results-podium-row');
    expect(podiumRow.querySelector('.results-podium-venue')).toBeNull();
    expect(podiumRow.textContent).toContain('No Cafe');
  });

  it('draws a Throwdown payload (no scores) with dashes, never "undefined/undefined"', async () => {
    const throwdown = {
      event_id: 'ev1',
      payload: samplePayload({
        format: 'throwdown',
        podium: [{ rank: 1, name: 'Ana', cafe: 'Kopi' }],
      }),
      published_at: '2026-09-16T00:00:00Z',
    };
    // the newest row is the page's featured result; the Throwdown one is then drawn as an archive row too
    const newest = {
      event_id: 'ev2',
      payload: samplePayload({ eventName: 'Newer' }),
      published_at: '2026-09-17T00:00:00Z',
    };
    const rows = [newest, throwdown];
    await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
    expect(root.textContent).toContain('Ana');
    expect(root.textContent).not.toContain('undefined');
    const archiveRows = [...root.querySelectorAll('.results-archive-row')];
    const td = archiveRows.find((r) => r.textContent.includes('Ana'));
    expect(td.querySelector('.results-archive-result').textContent).toBe('—');
  });

  describe('a genuinely hung load', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('times out rather than leaving "Loading results…" as a permanent resting state', async () => {
      const hungClient = {
        from: () => ({
          select: () => hungClient.from(),
          order: () => new Promise(() => {}),
        }),
      };
      const mountPromise = mountResultsScreen(root, { client: hungClient });
      await vi.advanceTimersByTimeAsync(0);
      expect(root.textContent).toContain('Loading results…');

      await vi.advanceTimersByTimeAsync(DEFAULT_LOAD_TIMEOUT_MS - 1);
      expect(root.textContent).toContain('Loading results…');

      await vi.advanceTimersByTimeAsync(1);
      await mountPromise;
      expect(root.textContent).toContain('taking longer than expected');
      expect(root.querySelector('.results-outline')).toBeNull();
    });
  });
  it('gives an archived event with no winner neither a table row nor a disclosure', async () => {
    const rows = [
      { event_id: 'ev1', payload: samplePayload(), published_at: '2026-09-16T00:00:00Z' },
      {
        event_id: 'ev2',
        payload: samplePayload({ eventName: 'No Podium Event', podium: [] }),
        published_at: '2026-08-30T00:00:00Z',
      },
      {
        event_id: 'ev3',
        payload: samplePayload({ eventName: 'Has Podium' }),
        published_at: '2026-08-01T00:00:00Z',
      },
    ];
    await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });

    expect(root.querySelectorAll('.results-archive-row')).toHaveLength(1);
    expect(
      [...root.querySelectorAll('.results-archive-detail summary')].map((s) => s.textContent),
    ).toEqual(['How “Has Podium” was scored']);
  });

  describe('whose event it is (T-TEN.D3)', () => {
    const row = (overrides, id = 'ev1', at = '2026-09-16T00:00:00Z') => ({
      event_id: id,
      payload: samplePayload(overrides),
      published_at: at,
    });

    it('names the organiser on the latest result and in the archive row', async () => {
      await mountResultsScreen(root, {
        client: fakeClient({
          data: [
            row({ org_name: 'Grey Matter Coffee Werks' }),
            row({ org_name: 'Grey Matter Coffee Werks' }, 'ev2', '2026-08-30T00:00:00Z'),
          ],
          error: null,
        }),
      });
      expect(root.querySelector('.results-latest-meta').textContent).toBe(
        'Cup Taster, 14 Sept 2026, Jakarta. Organised by Grey Matter Coffee Werks',
      );
      expect(root.querySelector('.results-archive-organiser').textContent).toBe(
        'Organised by Grey Matter Coffee Werks',
      );
      // said to a screen reader, shown as the name alone
      expect(root.querySelector('.results-archive-organiser .sr-only').textContent).toBe(
        'Organised by ',
      );
    });

    it('tells two organisers apart: the latest result and the archive each carry their own', async () => {
      await mountResultsScreen(root, {
        client: fakeClient({
          data: [
            row({ org_name: 'Alpha Coffee', eventName: 'Alpha Open' }, 'ev1'),
            row(
              { org_name: 'Bravo Roasters', eventName: 'Bravo Open' },
              'ev2',
              '2026-08-30T00:00:00Z',
            ),
          ],
          error: null,
        }),
      });
      expect(root.querySelector('.results-latest-meta').textContent).toContain(
        'Organised by Alpha Coffee',
      );
      const cells = [...root.querySelectorAll('.results-archive-row')].map(
        (tr) => tr.querySelector('.results-archive-organiser')?.textContent,
      );
      expect(cells).toEqual(['Organised by Bravo Roasters']);
    });

    it('shows nothing for a row published before the name was stamped, and still renders it', async () => {
      await mountResultsScreen(root, {
        client: fakeClient({
          data: [row({}), row({}, 'ev2', '2026-08-30T00:00:00Z')],
          error: null,
        }),
      });
      expect(root.querySelector('.results-archive-organiser')).toBeNull();
      expect(root.querySelector('.results-latest-meta').textContent).toBe(
        'Cup Taster, 14 Sept 2026, Jakarta',
      );
      expect(root.textContent).not.toContain('Organised by');
      expect(root.querySelectorAll('.results-archive-row')).toHaveLength(1);
    });

    it('shows the name as text, never as markup', async () => {
      const hostile = '<img src=x onerror=alert(1)> Coffee';
      await mountResultsScreen(root, {
        client: fakeClient({
          data: [
            row({ org_name: hostile }),
            row({ org_name: hostile }, 'ev2', '2026-08-30T00:00:00Z'),
          ],
          error: null,
        }),
      });
      expect(root.querySelector('img')).toBeNull();
      expect(root.querySelector('.results-archive-organiser').textContent).toBe(
        `Organised by ${hostile}`,
      );
    });

    it('cleans the name of text-direction controls, and a blank name shows nothing', async () => {
      await mountResultsScreen(root, {
        client: fakeClient({
          data: [
            row({ org_name: '\u202EAlpha Coffee' }),
            row({ org_name: '   ' }, 'ev2', '2026-08-30T00:00:00Z'),
          ],
          error: null,
        }),
      });
      expect(root.querySelector('.results-latest-meta').textContent).toContain(
        'Organised by Alpha Coffee',
      );
      expect(root.querySelector('.results-latest-meta').textContent).not.toContain('\u202E');
      expect(root.querySelector('.results-archive-organiser')).toBeNull();
    });
  });

  // T-ARC.4: the archive pipeline writes a named-only stub (no podium) for an event whose organiser did not list results.
  describe('a named-only stub entry', () => {
    const stub = (overrides = {}) => ({
      format: 'cup_taster',
      eventName: 'Unlisted Cup',
      city: 'Kuala Belait',
      eventDate: '2026-10-30',
      listing: 'named_only',
      ...overrides,
    });

    it('lists the stub by name with no winner, and still features the newest event that has a podium', async () => {
      const rows = [
        { event_id: 'stub1', payload: stub(), published_at: '2026-11-02T10:00:00Z' },
        { event_id: 'ev1', payload: samplePayload(), published_at: '2026-10-01T10:00:00Z' },
      ];
      await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
      expect(root.querySelector('#latest-title').textContent).toBe(
        'Latest: Jakarta Cup Tasters #09',
      );
      const archiveRows = [...root.querySelectorAll('.results-archive-row')];
      expect(archiveRows).toHaveLength(1);
      expect(archiveRows[0].textContent).toContain('Unlisted Cup');
      expect(archiveRows[0].textContent).toContain('Results not published');
      expect(archiveRows[0].querySelector('.results-score')).toBeNull();
      // only the podium event has a results sheet link
      expect(root.querySelectorAll('.results-sheet-open, .results-sheet-link')).toHaveLength(1);
    });

    it('renders when EVERY row is a stub: no latest card, the archive names them all, nothing throws', async () => {
      const rows = [
        { event_id: 's1', payload: stub(), published_at: '2026-11-02T10:00:00Z' },
        {
          event_id: 's2',
          payload: stub({ eventName: 'Second' }),
          published_at: '2026-11-01T10:00:00Z',
        },
      ];
      await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
      expect(root.querySelector('#latest-title')).toBeNull();
      expect(root.querySelectorAll('.results-archive-row')).toHaveLength(2);
      expect(root.querySelector('#results-title').textContent).toBe('Every table tells a story.');
    });

    it('still skips a row with neither a podium nor the stub marker', async () => {
      const rows = [
        { event_id: 'ev1', payload: samplePayload(), published_at: '2026-10-01T10:00:00Z' },
        {
          event_id: 'odd',
          payload: { eventName: 'Odd', podium: [] },
          published_at: '2026-09-01T10:00:00Z',
        },
      ];
      await mountResultsScreen(root, { client: fakeClient({ data: rows, error: null }) });
      expect(root.querySelectorAll('.results-archive-row')).toHaveLength(0);
    });
  });
});
