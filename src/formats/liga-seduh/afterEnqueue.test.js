import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { _clearAllForTests } from '../../core/db.js';
import { _resetOutboxOwnerForTests, listAllOperations } from '../../core/outbox.js';
import { confirmMatch, setAfterEnqueueHook, LIGA_OPERATIONS } from './data.js';
import { enqueueLigaLive, LIGA_LIVE_OPERATION } from './liveSession.js';

beforeEach(async () => {
  await _clearAllForTests();
  _resetOutboxOwnerForTests();
  setAfterEnqueueHook(null);
});

// A flush that cannot complete (offline): the handler never settles a result, so the queue keeps what it was given.
const stuck = { [LIGA_OPERATIONS.confirm]: () => new Promise(() => {}) };

describe('the live publish is queued behind the write, before its flush', () => {
  it('the hook runs after the write is queued and before the flush, so the publish sits behind it', async () => {
    const seen = [];
    setAfterEnqueueHook(async (type) => {
      seen.push([type, (await listAllOperations()).map((o) => o.type)]);
      await enqueueLigaLive({ event: { id: 'ev', org_id: 'org', is_test: true } });
    });
    // do not await: the flush is stuck, as on a hanging connection
    confirmMatch({ orgId: 'org', matchId: 'm', expectedPlacements: ['a'] }, stuck);
    await new Promise((r) => setTimeout(r, 50));
    const queued = (await listAllOperations()).map((o) => o.type);
    expect(seen[0]).toEqual([LIGA_OPERATIONS.confirm, [LIGA_OPERATIONS.confirm]]);
    expect(queued).toEqual([LIGA_OPERATIONS.confirm, LIGA_LIVE_OPERATION]);
  });

  it('a hook that throws never fails the write', async () => {
    setAfterEnqueueHook(async () => {
      throw new Error('boom');
    });
    confirmMatch({ orgId: 'org', matchId: 'm', expectedPlacements: ['a'] }, stuck);
    await new Promise((r) => setTimeout(r, 50));
    expect((await listAllOperations()).map((o) => o.type)).toEqual([LIGA_OPERATIONS.confirm]);
  });
});
