// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../core/events.js', () => ({ findEvent: vi.fn() }));
vi.mock('./data.js', () => ({ loadThrowdown: vi.fn() }));
vi.mock('./resultsPublishing.js', () => ({
  buildThrowdownPayload: vi.fn(),
  publishBlocker: vi.fn(),
}));

import { findEvent } from '../../core/events.js';
import { loadThrowdown } from './data.js';
import { buildThrowdownPayload, publishBlocker } from './resultsPublishing.js';
import { buildArchiveSnapshot } from './archiveSnapshot.js';

const bracket = { complete: true };
const entries = [{ id: 'a' }];

beforeEach(() => {
  vi.resetAllMocks();
  findEvent.mockResolvedValue({ id: 'ev1', is_test: false });
  loadThrowdown.mockResolvedValue({ bracket, entries });
  publishBlocker.mockReturnValue(null);
  buildThrowdownPayload.mockReturnValue({ podium: [{ rank: 1, name: 'A' }] });
});

describe('Throwdown buildArchiveSnapshot', () => {
  it('builds the SAME payload the manual publish builds, in podium scope', async () => {
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toEqual({
      podium: [{ rank: 1, name: 'A' }],
    });
    expect(buildThrowdownPayload).toHaveBeenCalledWith({
      event: { id: 'ev1', is_test: false },
      bracket,
      entries,
      scope: 'podium',
    });
  });

  it('stages nothing for a test event, and reads nothing else first', async () => {
    findEvent.mockResolvedValue({ id: 'ev1', is_test: true });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    expect(loadThrowdown).not.toHaveBeenCalled();
  });

  it('stages nothing while there is no champion or the 3rd place match is open (the tick then publishes a stub)', async () => {
    publishBlocker.mockReturnValue('no_champion');
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    expect(buildThrowdownPayload).not.toHaveBeenCalled();
  });

  it('stages nothing for an empty podium or one wider than the eight rows the archive accepts', async () => {
    buildThrowdownPayload.mockReturnValue({ podium: [] });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
    buildThrowdownPayload.mockReturnValue({
      podium: Array.from({ length: 9 }, () => ({ name: 'x' })),
    });
    expect(await buildArchiveSnapshot({ eventId: 'ev1' }, {})).toBeNull();
  });
});
