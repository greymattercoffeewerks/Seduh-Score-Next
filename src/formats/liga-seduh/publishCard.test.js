// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadLiga: vi.fn(),
  findPublished: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  setNote: vi.fn(),
}));
vi.mock('./data.js', () => ({ loadLiga: mocks.loadLiga }));
vi.mock('../../core/publicResults.js', () => ({
  findPublishedResultForEvent: mocks.findPublished,
  publishEventResults: mocks.publish,
  unpublishEventResults: mocks.unpublish,
  setResultsNote: mocks.setNote,
}));

const { buildPublishCard } = await import('./publishCard.js');

const entries = ['Ana', 'Bima', 'Citra'].map((n) => ({
  id: n,
  display_name: n,
  cafe: `${n} Cafe`,
  withdrawn: false,
}));
const brewers = entries.map((e) => ({ entry_id: e.id, withdrawn_after_round: null }));
const tri = ['Ana', 'Bima', 'Citra'];
const decided = {
  entries,
  brewers,
  matches: [
    {
      id: 'r',
      round: 1,
      position: 1,
      type: 'triad',
      brewerIds: tri,
      counts: { Ana: 2, Bima: 1 },
      revoteCounts: {},
      confirmed: true,
      isFinal: false,
    },
    {
      id: 'f',
      round: 2,
      position: 1,
      type: 'triad',
      brewerIds: tri,
      counts: { Bima: 5 },
      revoteCounts: { Ana: 3, Citra: 2 },
      confirmed: true,
      isFinal: true,
    },
  ],
};
const unfinished = { ...decided, matches: decided.matches.slice(0, 1) };
const realEvent = {
  id: 'ev1',
  org_id: 'org1',
  format: 'liga_seduh',
  name: 'Night',
  is_test: false,
};
const click = (card, text) =>
  [...card.querySelectorAll('button')].find((b) => b.textContent === text).click();
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = '';
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.findPublished.mockResolvedValue(null);
  mocks.publish.mockResolvedValue(undefined);
  mocks.loadLiga.mockResolvedValue(decided);
});

describe('the Liga Seduh Public results card', () => {
  it('on a test event offers only a preview, never Publish, and never asks the database', async () => {
    const { card, ready } = buildPublishCard({
      event: { ...realEvent, is_test: true },
      data: decided,
      client: {},
    });
    await ready;
    expect([...card.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Preview the results sheet',
    ]);
    expect(mocks.findPublished).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('disables Publish and says why until the Final is decided', async () => {
    const { card, ready } = buildPublishCard({ event: realEvent, data: unfinished, client: {} });
    await ready;
    const publish = [...card.querySelectorAll('button')].find(
      (b) => b.textContent === 'Publish results',
    );
    expect(publish.disabled).toBe(true);
    expect(card.textContent).toContain('Final is decided');
  });

  it('publishes the full standings by default, from a fresh read, to the event’s own organisation', async () => {
    const { card, ready } = buildPublishCard({ event: realEvent, data: decided, client: {} });
    await ready;
    click(card, 'Publish results');
    await settle();
    expect(mocks.loadLiga).toHaveBeenCalledWith('ev1', {});
    const [orgId, eventId, payload] = mocks.publish.mock.calls[0];
    expect([orgId, eventId]).toEqual(['org1', 'ev1']);
    expect(payload.podium[0]).toEqual({ rank: 1, name: 'Bima', cafe: 'Bima Cafe' });
    expect(payload.standings).toHaveLength(3);
  });

  it('tells the page when it publishes and when it unpublishes, and not when the database refuses', async () => {
    const changes = [];
    const { card, ready } = buildPublishCard({
      event: realEvent,
      data: decided,
      client: {},
      onPublishedChange: (v) => changes.push(v),
    });
    await ready;
    mocks.publish.mockRejectedValueOnce(new Error('refused'));
    click(card, 'Publish results');
    await settle();
    expect(changes).toEqual([]);
    click(card, 'Publish results');
    await settle();
    expect(changes).toEqual([true]);
    mocks.unpublish.mockResolvedValue(undefined);
    click(card, 'Unpublish');
    await settle();
    expect(changes).toEqual([true, false]);
  });

  it('with a note attached, tells the page only once the confirm step is answered "unpublish"', async () => {
    mocks.findPublished.mockResolvedValue({
      payload: { level: 'full' },
      published_at: '2026-12-23T10:00:00Z',
      organiser_note: 'Round 2 ran short.',
      organiser_note_at: '2026-12-23T11:00:00Z',
    });
    mocks.unpublish.mockResolvedValue(undefined);
    const changes = [];
    const { card, ready } = buildPublishCard({
      event: realEvent,
      data: decided,
      client: {},
      onPublishedChange: (v) => changes.push(v),
    });
    await ready;
    click(card, 'Unpublish');
    await settle();
    // the confirm step is showing: nothing has changed yet
    expect(changes).toEqual([]);
    expect(mocks.unpublish).not.toHaveBeenCalled();
    click(card, 'Keep published');
    await settle();
    expect(changes).toEqual([]);
    click(card, 'Unpublish');
    await settle();
    click(card, 'Unpublish and delete note');
    await settle();
    expect(mocks.unpublish).toHaveBeenCalledTimes(1);
    expect(changes).toEqual([false]);
  });

  it('publishes the podium only when that is chosen', async () => {
    const { card, ready } = buildPublishCard({ event: realEvent, data: decided, client: {} });
    await ready;
    const podiumOnly = card.querySelector('#liga-publish-scope-podium');
    podiumOnly.checked = true;
    podiumOnly.dispatchEvent(new Event('change'));
    click(card, 'Publish results');
    await settle();
    expect('standings' in mocks.publish.mock.calls[0][2]).toBe(false);
  });

  it('says in words when the database refuses', async () => {
    mocks.publish.mockRejectedValue(new Error('something odd'));
    const { card, ready } = buildPublishCard({ event: realEvent, data: decided, client: {} });
    await ready;
    click(card, 'Publish results');
    await settle();
    expect(card.textContent).toContain('Something went wrong publishing that');
  });
});
