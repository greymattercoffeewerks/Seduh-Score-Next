// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deriveBracket } from './bracket.js';

const mocks = vi.hoisted(() => ({
  loadThrowdown: vi.fn(),
  findPublished: vi.fn(),
  publish: vi.fn(),
  unpublish: vi.fn(),
  setNote: vi.fn(),
}));
vi.mock('./data.js', () => ({ loadThrowdown: mocks.loadThrowdown }));
vi.mock('../../core/publicResults.js', () => ({
  findPublishedResultForEvent: mocks.findPublished,
  publishEventResults: mocks.publish,
  unpublishEventResults: mocks.unpublish,
  setResultsNote: mocks.setNote,
}));

const { buildPublishCard } = await import('./publishCard.js');

const entries = ['Ana', 'Bima'].map((n) => ({
  id: n,
  display_name: n,
  cafe: `${n} Cafe`,
  withdrawn: false,
}));
function finished() {
  return deriveBracket({
    rounds: [{ id: 'r1', position: 1, kind: 'pair', phase: 'main' }],
    matches: [{ id: 'm1', round_id: 'r1', position: 1, result_kind: 'votes', confirmed_at: 't' }],
    slots: [
      { id: 'a', match_id: 'm1', position: 1, entry_id: 'Ana' },
      { id: 'b', match_id: 'm1', position: 2, entry_id: 'Bima' },
    ],
    votes: [{ match_id: 'm1', slot_id: 'a' }],
    entries,
  });
}
function unfinished() {
  return deriveBracket({
    rounds: [{ id: 'r1', position: 1, kind: 'pair', phase: 'main' }],
    matches: [{ id: 'm1', round_id: 'r1', position: 1, result_kind: null }],
    slots: [
      { id: 'a', match_id: 'm1', position: 1, entry_id: 'Ana' },
      { id: 'b', match_id: 'm1', position: 2, entry_id: 'Bima' },
    ],
    votes: [],
    entries,
  });
}
const realEvent = { id: 'ev1', org_id: 'org1', format: 'throwdown', name: 'Night', is_test: false };
const buttons = (card) => [...card.querySelectorAll('button')].map((b) => b.textContent);
const click = (card, text) =>
  [...card.querySelectorAll('button')].find((b) => b.textContent === text).click();
const settle = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = '';
  Object.values(mocks).forEach((m) => m.mockReset());
  mocks.findPublished.mockResolvedValue(null);
  mocks.publish.mockResolvedValue(undefined);
  mocks.unpublish.mockResolvedValue(undefined);
  mocks.setNote.mockResolvedValue({
    note: 'Final played as a 3-way',
    noteAt: '2026-12-04T01:00:00Z',
  });
  mocks.loadThrowdown.mockResolvedValue({ bracket: finished(), entries });
});

describe('the Public results card', () => {
  it('on a test event offers only a TEST DATA preview, never Publish, and never asks the database', async () => {
    const { card, ready } = buildPublishCard({
      event: { ...realEvent, is_test: true },
      bracket: finished(),
      client: {},
    });
    await ready;
    expect(card.textContent).toMatch(/test event/i);
    expect(card.textContent).toMatch(/cannot be published/i);
    expect(buttons(card)).toEqual(['Preview the results sheet']);
    expect(mocks.findPublished).not.toHaveBeenCalled();
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('previews a test event: stores a payload marked as a test preview and publishes nothing', async () => {
    const tab = { opener: 'x', location: {}, close: vi.fn() };
    vi.stubGlobal(
      'open',
      vi.fn(() => tab),
    );
    const store = new Map();
    const storage = { setItem: (k, v) => store.set(k, v) };
    const { card, ready } = buildPublishCard({
      event: { ...realEvent, is_test: true },
      bracket: finished(),
      client: {},
      storage,
    });
    await ready;
    click(card, 'Preview the results sheet');
    await settle();
    const saved = JSON.parse(store.get('seduh-sheet-preview:ev1'));
    expect(saved.payload.isTestPreview).toBe(true);
    expect(saved.payload.standings.length).toBe(2);
    expect(tab.location.href).toBe('/results/?preview=ev1');
    expect(mocks.publish).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('links the printable sheet once results are published', async () => {
    mocks.findPublished.mockResolvedValue({ payload: { standings: [] } });
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    expect(card.querySelector('a[href="/results/?sheet=ev1"]')).not.toBeNull();
  });

  it('disables Publish and says why while the event has no champion', async () => {
    const { card, ready } = buildPublishCard({
      event: realEvent,
      bracket: unfinished(),
      client: {},
    });
    await ready;
    const publish = [...card.querySelectorAll('button')].find(
      (b) => b.textContent === 'Publish results',
    );
    expect(publish.disabled).toBe(true);
    expect(card.textContent).toContain('not finished yet');
  });

  it('publishes the full standings by default, from a fresh read, to the event’s own organisation', async () => {
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    expect(card.querySelector('#td-publish-scope-full').checked).toBe(true);
    click(card, 'Publish results');
    await settle();
    expect(mocks.loadThrowdown).toHaveBeenCalledWith('ev1', {});
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    const [orgId, eventId, payload] = mocks.publish.mock.calls[0];
    expect([orgId, eventId]).toEqual(['org1', 'ev1']);
    expect(payload.format).toBe('throwdown');
    expect(payload.podium.map((p) => p.name)).toEqual(['Ana', 'Bima']);
    expect(payload.standings).toHaveLength(2);
    expect(card.textContent).toContain('Published to the public results archive');
    expect(buttons(card)).toEqual(['Add a note', 'Unpublish', 'Update published results']);
  });

  it('publishes the podium only when that is chosen', async () => {
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    document.body.append(card); // a radio only changes when it is in the document
    card.querySelector('#td-publish-scope-podium').click();
    click(card, 'Publish results');
    await settle();
    expect(mocks.publish.mock.calls[0][2].standings).toBeUndefined();
  });

  it('does not publish when the fresh read shows the event is no longer finished', async () => {
    mocks.loadThrowdown.mockResolvedValue({ bracket: unfinished(), entries });
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    click(card, 'Publish results');
    await settle();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(card.querySelector(':scope > [role="status"]').textContent).toContain(
      'not finished yet',
    );
  });

  it('reflects an existing publication, and offers Update and Unpublish', async () => {
    mocks.findPublished.mockResolvedValue({ payload: { podium: [{}], standings: [{}] } });
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    expect(card.textContent).toContain('published to the public archive (the full standings)');
    expect(buttons(card)).toEqual(['Add a note', 'Unpublish', 'Update published results']);
    click(card, 'Unpublish');
    await settle();
    expect(mocks.unpublish).toHaveBeenCalledWith('org1', 'ev1', {});
    expect(card.textContent).toContain('Removed from the public results archive');
    expect(buttons(card)).toEqual(['Publish results']);
  });

  it('turns the database’s test-event refusal into a plain sentence, not a raw error', async () => {
    mocks.publish.mockRejectedValue({
      message: 'publish_event_results: refusing to publish a test event (ev1)',
      code: 'P0001',
    });
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    click(card, 'Publish results');
    await settle();
    const feedback = card.querySelector(':scope > [role="status"]');
    expect(feedback.dataset.tone).toBe('error');
    expect(feedback.textContent).toMatch(/test events are never published/i);
    expect(feedback.textContent).not.toContain('P0001');
    // the organiser can try again
    expect(buttons(card)).toEqual(['Publish results']);
    expect(card.querySelector('button').disabled).toBe(false);
  });

  it('offers no publish while it cannot tell whether results are already published, and rechecks on request', async () => {
    mocks.findPublished.mockRejectedValueOnce(new Error('network'));
    const { card, ready } = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
    await ready;
    expect(card.textContent).toContain('Could not check');
    expect(buttons(card)).toEqual(['Check again']);
    mocks.findPublished.mockResolvedValueOnce({ payload: { podium: [{}] } });
    click(card, 'Check again');
    await settle();
    expect(card.textContent).toContain('published to the public archive (the podium only)');
  });

  it('does not publish for a screen that was left before the fresh read came back', async () => {
    const controller = new AbortController();
    const { card, ready } = buildPublishCard({
      event: realEvent,
      bracket: finished(),
      client: {},
      signal: controller.signal,
    });
    await ready;
    click(card, 'Publish results');
    controller.abort();
    await settle();
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(card.querySelector(':scope > [role="status"]').textContent).toBe('');
  });

  it('writes nothing to the card when the screen is left while the publish is in flight', async () => {
    let finish;
    mocks.publish.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const controller = new AbortController();
    const { card, ready } = buildPublishCard({
      event: realEvent,
      bracket: finished(),
      client: {},
      signal: controller.signal,
    });
    await ready;
    click(card, 'Publish results');
    await settle();
    expect(mocks.publish).toHaveBeenCalledTimes(1);
    controller.abort();
    finish();
    await settle();
    expect(card.querySelector(':scope > [role="status"]').textContent).toBe('');
    expect(card.textContent).not.toContain('Published to the public');
  });

  describe('the note from the organisers', () => {
    const publishedRow = (extra = {}) => ({
      payload: { podium: [{}], standings: [{}] },
      organiser_note: null,
      organiser_note_at: null,
      ...extra,
    });
    const open = async () => {
      const built = buildPublishCard({ event: realEvent, bracket: finished(), client: {} });
      await built.ready;
      return built.card;
    };
    const type = (card, text) => {
      const field = card.querySelector('textarea');
      field.value = text;
      field.dispatchEvent(new Event('input'));
    };

    it('before publishing, says a note can be added once published and offers no editor', async () => {
      const card = await open();
      expect(card.textContent).toContain('once the results are published');
      expect(card.querySelector('textarea')).toBeNull();
    });

    it('saves a note through setResultsNote without republishing, and announces it', async () => {
      mocks.findPublished.mockResolvedValue(publishedRow());
      const card = await open();
      click(card, 'Add a note');
      expect(card.querySelector('.results-note-counter').textContent).toBe('0 / 300');
      expect(
        [...card.querySelectorAll('button')].find((b) => b.textContent === 'Save note').disabled,
      ).toBe(true);
      type(card, '  Final played as a 3-way ');
      expect(card.querySelector('.results-note-counter').textContent).toBe('26 / 300');
      expect(card.querySelector('.results-note-preview').textContent).toContain(
        'Note from the organisers:Final played as a 3-way',
      );
      click(card, 'Save note');
      await settle();
      expect(mocks.setNote).toHaveBeenCalledWith('org1', 'ev1', 'Final played as a 3-way', {});
      expect(mocks.publish).not.toHaveBeenCalled();
      expect(card.querySelector('.results-note-live').textContent).toBe(
        'Note saved. It is on the public results now.',
      );
      expect(card.querySelector('.results-note-saved').textContent).toBe('Final played as a 3-way');
    });

    it('says what went wrong in plain words and keeps the draft', async () => {
      mocks.findPublished.mockResolvedValue(publishedRow());
      mocks.setNote.mockRejectedValue({
        hint: 'note_bad_character',
        message: 'results note: boom',
      });
      const card = await open();
      click(card, 'Add a note');
      type(card, 'abc');
      click(card, 'Save note');
      await settle();
      const live = card.querySelector('.results-note-live');
      expect(live.dataset.tone).toBe('error');
      expect(live.textContent).toBe(
        'The note has a character that cannot be shown. Remove it and try again.',
      );
      expect(card.querySelector('textarea').value).toBe('abc');
    });

    it('Remove note sends an empty note and says so', async () => {
      mocks.findPublished.mockResolvedValue(
        publishedRow({ organiser_note: 'Old', organiser_note_at: '2026-12-01T00:00:00Z' }),
      );
      mocks.setNote.mockResolvedValue({ note: null, noteAt: null });
      const card = await open();
      expect(card.querySelector('.results-note-saved').textContent).toBe('Old');
      click(card, 'Remove note');
      await settle();
      expect(mocks.setNote).toHaveBeenCalledWith('org1', 'ev1', '', {});
      expect(card.querySelector('.results-note-live').textContent).toBe('Note removed.');
      expect(buttons(card)).toContain('Add a note');
    });

    it('Update published results keeps the note and says so', async () => {
      mocks.findPublished.mockResolvedValue(publishedRow({ organiser_note: 'Kept me' }));
      const card = await open();
      click(card, 'Update published results');
      await settle();
      expect(card.textContent).toContain('Your note was kept.');
      expect(card.querySelector('.results-note-saved').textContent).toBe('Kept me');
    });

    it('Unpublish with a note asks first, and Keep published changes nothing', async () => {
      mocks.findPublished.mockResolvedValue(publishedRow({ organiser_note: 'Kept me' }));
      const card = await open();
      click(card, 'Unpublish');
      expect(mocks.unpublish).not.toHaveBeenCalled();
      expect(card.textContent).toContain('This also deletes the note from the organisers');
      click(card, 'Keep published');
      expect(mocks.unpublish).not.toHaveBeenCalled();
      expect(buttons(card)).toContain('Update published results');
      click(card, 'Unpublish');
      click(card, 'Unpublish and delete note');
      await settle();
      expect(mocks.unpublish).toHaveBeenCalledWith('org1', 'ev1', {});
      expect(buttons(card)).toEqual(['Publish results']);
      expect(card.textContent).toContain('once the results are published');
    });
  });
});
