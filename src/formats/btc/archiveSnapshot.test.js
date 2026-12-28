// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./publishCard.js', () => ({ loadBtcPayload: vi.fn() }));

import { loadBtcPayload } from './publishCard.js';
import { buildArchiveSnapshot } from './archiveSnapshot.js';

beforeEach(() => {
  vi.resetAllMocks();
  loadBtcPayload.mockResolvedValue({
    blocker: null,
    event: { id: 'ev1', is_test: false },
    payload: { podium: [{ rank: 1, name: 'Team A' }] },
  });
});

describe('BTC buildArchiveSnapshot', () => {
  it('builds the SAME payload the manual publish builds, asking for the podium scope', async () => {
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toEqual({
      podium: [{ rank: 1, name: 'Team A' }],
    });
    expect(loadBtcPayload).toHaveBeenCalledWith('ev1', {}, 'podium');
  });

  it('stages nothing for a test event', async () => {
    loadBtcPayload.mockResolvedValue({
      blocker: null,
      event: { is_test: true },
      payload: { podium: [{ name: 'A' }] },
    });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
  });

  it('stages nothing while the knockout is undrawn or the podium is open', async () => {
    loadBtcPayload.mockResolvedValue({
      blocker: 'podium_pending',
      event: { is_test: false },
      payload: null,
    });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
  });

  it('stages nothing for an empty podium or one wider than the eight rows the archive accepts', async () => {
    loadBtcPayload.mockResolvedValue({
      blocker: null,
      event: { is_test: false },
      payload: { podium: [] },
    });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    loadBtcPayload.mockResolvedValue({
      blocker: null,
      event: { is_test: false },
      payload: { podium: Array.from({ length: 9 }, () => ({ name: 'x' })) },
    });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
  });
});
