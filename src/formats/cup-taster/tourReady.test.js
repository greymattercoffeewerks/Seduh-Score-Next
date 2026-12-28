// A first-time visitor must get the whole tour, so a screen offers it only when its real steps can show, and the tour is
// not marked as seen before that (core/tour.js `when`). Auto-start is off under automation, so core/tour.js is replaced
// here and each screen's `when` is read directly.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const scheduled = [];
vi.mock('../../core/tour.js', async (importOriginal) => ({
  ...(await importOriginal()),
  scheduleTour: vi.fn((opts) => {
    scheduled.push(opts);
    return () => {};
  }),
}));

const { mountEventDashboardScreen } = await import('./eventDashboardScreen.js');
const { mountHeatGenerationScreen } = await import('./heatsScreen.js');
const { mountSetupScreen } = await import('./setupScreen.js');
const { mountRosterScreen } = await import('./rosterScreen.js');
const { DASHBOARD_TOUR_ID, HEATS_TOUR_ID, SETUP_TOUR_ID, ROSTER_TOUR_ID } =
  await import('./tours.js');

function fakeClient(tables) {
  return {
    from(table) {
      const response = tables[table] ?? { data: null, error: null };
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        single: () => Promise.resolve(response),
        maybeSingle: () => Promise.resolve(response),
        then: (a, b) => Promise.resolve(response).then(a, b),
      };
      return builder;
    },
  };
}

const event = { id: 'ev1', org_id: 'o1', name: 'Cup', is_test: false };
const stage = {
  id: 's1',
  event_id: 'ev1',
  ordinal: 1,
  kind: 'prelims',
  cutoff: 8,
  set_count: 5,
  duration_secs: 480,
};
const lastFor = (id) => scheduled.filter((o) => o.id === id).at(-1);

beforeEach(() => {
  scheduled.length = 0;
});

describe('a tour is offered only when its real steps can show', () => {
  it('dashboard: not with no stages (no "Your stages" step), yes with stages', async () => {
    const mount = (stages) =>
      mountEventDashboardScreen(document.createElement('div'), {
        eventId: 'ev1',
        client: fakeClient({
          events: { data: event, error: null },
          ct_stages: { data: stages, error: null },
          ct_heats: { data: [], error: null },
          event_entries: { data: [], error: null },
        }),
      });
    await mount([]);
    expect(lastFor(DASHBOARD_TOUR_ID).when()).toBe(false);
    await mount([stage]);
    expect(lastFor(DASHBOARD_TOUR_ID).when()).toBe(true);
  });

  it('heats: not before anyone is seeded into the stage, yes once they are', async () => {
    const mount = (stageEntries, roster) =>
      mountHeatGenerationScreen(document.createElement('div'), {
        eventId: 'ev1',
        stageId: 's1',
        client: fakeClient({
          events: { data: event, error: null },
          ct_stages: { data: stage, error: null },
          ct_stage_entries: { data: stageEntries, error: null },
          event_entries: { data: roster, error: null },
          ct_heats: { data: [], error: null },
        }),
      });
    await mount([], []);
    expect(lastFor(HEATS_TOUR_ID).when()).toBe(false);
    await mount(
      [{ id: 'se1', stage_id: 's1', entry_id: 'e1' }],
      [{ id: 'e1', event_id: 'ev1', display_name: 'Cupper One', withdrawn: false }],
    );
    expect(lastFor(HEATS_TOUR_ID).when()).toBe(true);
  });

  it('stage plan: not with no stages, yes with one; the empty row list is hidden so it cannot be spotlit', async () => {
    const mount = async (stages) => {
      const root = document.createElement('div');
      await mountSetupScreen(root, {
        eventId: 'ev1',
        client: fakeClient({
          events: { data: event, error: null },
          ct_stages: { data: stages, error: null },
          ct_heats: { data: [], error: null },
        }),
      });
      return root;
    };
    const empty = await mount([]);
    expect(lastFor(SETUP_TOUR_ID).when()).toBe(false);
    expect(empty.querySelector('[data-tour="ct-stage-rows"]').hidden).toBe(true);
    const planned = await mount([stage]);
    expect(lastFor(SETUP_TOUR_ID).when()).toBe(true);
    expect(planned.querySelector('[data-tour="ct-stage-rows"]').hidden).toBe(false);
  });

  it('roster: always (its form and list are always there)', async () => {
    await mountRosterScreen(document.createElement('div'), {
      eventId: 'ev1',
      client: fakeClient({
        events: { data: event, error: null },
        event_entries: { data: [], error: null },
        people: { data: [], error: null },
      }),
    });
    expect(lastFor(ROSTER_TOUR_ID).when()).toBe(true);
  });
});
