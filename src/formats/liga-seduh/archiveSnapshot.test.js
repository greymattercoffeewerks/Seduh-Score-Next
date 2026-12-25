// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../core/events.js', () => ({ findEvent: vi.fn() }));
vi.mock('./data.js', () => ({ loadLiga: vi.fn() }));
vi.mock('./resultsPublishing.js', () => ({
  buildLigaPayload: vi.fn(),
  publishBlocker: vi.fn(),
}));

import { findEvent } from '../../core/events.js';
import { loadLiga } from './data.js';
import { buildLigaPayload, publishBlocker } from './resultsPublishing.js';
import { buildArchiveSnapshot } from './archiveSnapshot.js';

const data = { matches: [] };

beforeEach(() => {
  vi.resetAllMocks();
  findEvent.mockResolvedValue({ id: 'ev1', is_test: false });
  loadLiga.mockResolvedValue(data);
  publishBlocker.mockReturnValue(null);
  buildLigaPayload.mockReturnValue({ podium: [{ rank: 1, name: 'A' }] });
});

describe('Liga Seduh buildArchiveSnapshot', () => {
  it('builds the SAME payload the manual publish builds, in podium scope', async () => {
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toEqual({
      podium: [{ rank: 1, name: 'A' }],
    });
    expect(buildLigaPayload).toHaveBeenCalledWith({
      event: { id: 'ev1', is_test: false },
      data,
      scope: 'podium',
    });
  });

  it('stages nothing for a test event', async () => {
    findEvent.mockResolvedValue({ id: 'ev1', is_test: true });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    expect(loadLiga).not.toHaveBeenCalled();
  });

  it('stages nothing until the Final is confirmed', async () => {
    publishBlocker.mockReturnValue('final_pending');
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    expect(buildLigaPayload).not.toHaveBeenCalled();
  });

  it('stages nothing for an empty podium or one wider than the eight rows the archive accepts', async () => {
    buildLigaPayload.mockReturnValue({ podium: [] });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    buildLigaPayload.mockReturnValue({ podium: Array.from({ length: 9 }, () => ({ name: 'x' })) });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
  });
});
