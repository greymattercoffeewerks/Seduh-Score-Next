// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { createCardFeedback, buildSheetLink, openSheetPreview } from './publishCardKit.js';

describe('publishCardKit', () => {
  it('feedback keeps one live region and only changes its text and tone', () => {
    const { element, say } = createCardFeedback();
    say('Done', 'success');
    expect(element.textContent).toBe('Done');
    expect(element.dataset.tone).toBe('success');
    say('');
    expect(element.dataset.tone).toBeUndefined();
    expect(element.getAttribute('role')).toBe('status');
  });

  it('the sheet link opens the event sheet in a new tab and says so to a screen reader', () => {
    const a = buildSheetLink('e 1');
    expect(a.getAttribute('href')).toBe('/results/?sheet=e%201');
    expect(a.target).toBe('_blank');
    expect(a.textContent).toMatch(/opens in a new tab/);
  });

  const run = async (loadPayload, open) => {
    const store = {};
    const say = vi.fn();
    const onBusy = vi.fn();
    await openSheetPreview({
      event: { id: 'ev' },
      loadPayload,
      blockerWords: { nope: 'Not ready' },
      describeError: () => 'Broke',
      say,
      onBusy,
      storage: { setItem: (k, v) => (store[k] = v) },
      open,
    });
    return { store, say, onBusy };
  };

  it('stores the payload flagged as a test preview and points the tab at it', async () => {
    const tab = { location: {}, close: vi.fn() };
    const { store } = await run(
      async () => ({ blocker: null, payload: { a: 1 } }),
      () => tab,
    );
    expect(JSON.parse(store['seduh-sheet-preview:ev']).payload).toEqual({
      a: 1,
      isTestPreview: true,
    });
    expect(tab.location.href).toBe('/results/?preview=ev');
    expect(tab.opener).toBeNull();
  });

  it('closes the tab and says why when the event is not ready, or loading fails', async () => {
    const tab = { location: {}, close: vi.fn() };
    const r1 = await run(
      async () => ({ blocker: 'nope' }),
      () => tab,
    );
    expect(r1.say).toHaveBeenCalledWith('Not ready', 'error');
    const r2 = await run(
      async () => {
        throw new Error('x');
      },
      () => tab,
    );
    expect(r2.say).toHaveBeenCalledWith('Broke', 'error');
    expect(tab.close).toHaveBeenCalledTimes(2);
    expect(r2.onBusy).toHaveBeenLastCalledWith(false);
  });

  it('says so when the browser blocks the tab, and does not load anything', async () => {
    const loader = vi.fn();
    const r = await run(loader, () => null);
    expect(loader).not.toHaveBeenCalled();
    expect(r.say.mock.calls[0][1]).toBe('error');
  });
});
