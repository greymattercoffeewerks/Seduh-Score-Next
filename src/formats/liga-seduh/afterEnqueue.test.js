import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { _clearAllForTests } from '../../core/db.js';
import { _resetOutboxOwnerForTests, listAllOperations } from '../../core/outbox.js';
import {
  confirmMatch,
  setAfterEnqueueHook,
  clearAfterEnqueueHook,
  LIGA_OPERATIONS,
} from './data.js';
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
    let outcome = 'pending';
    confirmMatch({ orgId: 'org', matchId: 'm', expectedPlacements: ['a'] }, stuck).then(
      () => (outcome = 'resolved'),
      () => (outcome = 'rejected'),
    );
    await new Promise((r) => setTimeout(r, 50));
    // the write reached its flush (still pending on the stuck handler), so the hook's throw did not abort it
    expect(outcome).toBe('pending');
    expect((await listAllOperations()).map((o) => o.type)).toEqual([LIGA_OPERATIONS.confirm]);
  });

  it("a screen torn down late clears only its own hook, never its successor's", async () => {
    const seen = [];
    const first = async () => void seen.push('first');
    const second = async () => void seen.push('second');
    setAfterEnqueueHook(first);
    setAfterEnqueueHook(second); // the next screen mounted before the old one's abort ran
    clearAfterEnqueueHook(first);
    confirmMatch({ orgId: 'org', matchId: 'm', expectedPlacements: ['a'] }, stuck);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual(['second']);
    clearAfterEnqueueHook(second);
    confirmMatch({ orgId: 'org', matchId: 'm2', expectedPlacements: ['a'] }, stuck);
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toEqual(['second']);
  });

  it('says whether the publish really was queued, so a failed queue never excuses the fallback', async () => {
    expect(await enqueueLigaLive({ event: { id: 'ev', org_id: 'org', is_test: true } })).toBe(true);
    // is_test must be a boolean: an event without it cannot make an intent
    expect(await enqueueLigaLive({ event: { id: 'ev', org_id: 'org' } })).toBe(false);
  });
});
