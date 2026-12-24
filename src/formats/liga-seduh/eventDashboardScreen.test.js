import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const publishLigaLive = vi.fn();
vi.mock('./liveSession.js', () => ({
  publishLigaLive: (...args) => publishLigaLive(...args),
}));
// the Results card checks the archive itself; it has its own tests
const publishCardOptions = vi.hoisted(() => ({ current: null }));
vi.mock('./publishCard.js', () => ({
  buildPublishCard: (options) => {
    publishCardOptions.current = options;
    const card = document.createElement('section');
    card.className = 'stub-publish-card';
    card.append(document.createElement('h2'));
    card.scrollIntoView = vi.fn();
    return { card, setData() {} };
  },
}));

import { mountLigaEventDashboardScreen } from './eventDashboardScreen.js';
import { base, match, entries } from './dashboardFixtures.js';

const EVENT = {
  id: 'ev1',
  org_id: 'org1',
  name: 'Liga Demo',
  event_date: '2027-03-14',
  venue: 'Hall A',
};

function fakeClient(state) {
  return {
    from(table) {
      const answer = () => (table === 'live_sessions' ? state.live : { data: null, error: null });
      const builder = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        maybeSingle: () => Promise.resolve(answer()),
        single: () => Promise.resolve(answer()),
        then: (res, rej) => Promise.resolve(answer()).then(res, rej),
      };
      return builder;
    },
  };
}

describe('mountLigaEventDashboardScreen', () => {
  let root;
  let state;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    state = { live: { data: null, error: null } };
    publishLigaLive.mockReset();
  });
  afterEach(() => root.remove());

  const mount = (data, options = {}) =>
    mountLigaEventDashboardScreen(root, {
      eventId: 'ev1',
      client: fakeClient(state),
      loadData: async () => ({ ...data, event: EVENT }),
      ...options,
    });

  const midEvent = () =>
    base({
      matches: [
        match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } }),
        match(2, 1, ['e1', 'e2', 'e3'], { counts: { e1: 1, e2: 1, e3: 1 } }),
      ],
      entries: entries.slice(0, 3),
    });

  it('heads the page with the event name, focuses it, and puts the open round in the meta line', async () => {
    await mount(midEvent());
    const h1 = root.querySelector('h1');
    expect(h1.textContent).toBe('Liga Demo');
    expect(document.activeElement).toBe(h1);
    const meta = root.querySelector('.liga-event-meta').textContent;
    expect(meta).toContain('Round 2 of 2');
    expect(meta).toContain('Hall A');
  });

  it('draws one next-step card, the five phases, what needs the organiser and the table', async () => {
    await mount(midEvent());
    expect(root.querySelectorAll('.ok-next')).toHaveLength(1);
    expect(root.querySelectorAll('.runsheet > li')).toHaveLength(5);
    expect(root.querySelector('.needs-you').textContent).toContain('tiebreaker judge');
    expect(root.querySelector('.liga-dash-table')).not.toBeNull();
    expect(root.querySelector('.ok-live')).not.toBeNull();
    // the console is linked, and no Results card yet (no Final)
    expect(root.querySelector('.liga-event-links a').getAttribute('href')).toBe(
      '#/events/ev1/liga/matches',
    );
    expect(root.querySelector('.stub-publish-card')).toBeNull();
  });

  it('shows the champion and the Results card once the Final is confirmed', async () => {
    const regular = match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } });
    const final = match(0, 1, ['e1', 'e2', 'e3'], {
      isFinal: true,
      confirmed: true,
      counts: { e2: 3, e1: 2 },
    });
    await mount(
      base({ matches: [regular, final], entries: entries.slice(0, 3), judges: [{}, {}] }),
    );
    expect(root.querySelector('.liga-champion-name').textContent).toBe('Budi');
    expect(root.querySelector('.stub-publish-card')).not.toBeNull();
    // archive not read (null): the next step does not tell anyone to publish; the strip points at the Results card
    expect(root.querySelector('.ok-next-title').textContent).toBe('Nothing to do right now');
    expect(root.querySelector('.runsheet [aria-current]').textContent).toContain(
      'Check the Results card',
    );
  });

  it('follows the Results card: publishing finishes the last step, unpublishing reopens it', async () => {
    const regular = match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } });
    const final = match(0, 1, ['e1', 'e2', 'e3'], {
      isFinal: true,
      confirmed: true,
      counts: { e2: 3 },
    });
    await mount(
      base({
        matches: [regular, final],
        entries: entries.slice(0, 3),
        judges: [{}, {}],
        published: false,
      }),
    );
    expect(root.querySelector('.ok-next-title').textContent).toBe('Publish the results');
    publishCardOptions.current.onPublishedChange(true);
    await new Promise((r) => setTimeout(r, 5));
    expect(root.querySelector('.ok-next-title').textContent).toBe('Every phase is done');
    publishCardOptions.current.onPublishedChange(false);
    await new Promise((r) => setTimeout(r, 5));
    expect(root.querySelector('.ok-next-title').textContent).toBe('Publish the results');
  });

  it('"Go to the Results card" stays on the dashboard and moves to the card', async () => {
    const regular = match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } });
    const final = match(0, 1, ['e1', 'e2', 'e3'], {
      isFinal: true,
      confirmed: true,
      counts: { e2: 3 },
    });
    await mount(
      base({
        matches: [regular, final],
        entries: entries.slice(0, 3),
        judges: [{}, {}],
        published: false,
      }),
    );
    const link = root.querySelector('.ok-next-action');
    expect(link.getAttribute('href')).toBe('#/events/ev1');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    const card = root.querySelector('.stub-publish-card');
    expect(card.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(card.querySelector('h2'));
  });

  it('once the archive read says published, nothing is left to do', async () => {
    const regular = match(1, 1, ['e1', 'e2', 'e3'], { confirmed: true, counts: { e1: 2, e2: 1 } });
    const final = match(0, 1, ['e1', 'e2', 'e3'], {
      isFinal: true,
      confirmed: true,
      counts: { e2: 3 },
    });
    await mount(
      base({
        matches: [regular, final],
        entries: entries.slice(0, 3),
        judges: [{}, {}],
        published: true,
      }),
    );
    expect(root.querySelector('.ok-next-title').textContent).toBe('Every phase is done');
  });

  it('says so, with Retry, when the load fails', async () => {
    await mountLigaEventDashboardScreen(root, {
      eventId: 'ev1',
      client: fakeClient(state),
      loadData: async () => {
        throw new Error('boom');
      },
    });
    expect(root.querySelector('[data-tone="error"]')).not.toBeNull();
    expect(root.querySelector('button').textContent).toBe('Retry');
  });
});
