import { describe, it, expect } from 'vitest';
import { buildPublishCard } from './publishCard.js';

// A client whose public_results read answers `row` (null: nothing published).
const clientWith = (row) => ({
  from: () => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: row, error: null }),
    };
    return q;
  },
});
const texts = (card) => [...card.querySelectorAll('button, p')].map((n) => n.textContent);

describe('BTC public results card', () => {
  it('offers only a TEST DATA preview on a test event, never Publish', async () => {
    const { card, ready } = buildPublishCard({
      event: { id: 'e1', org_id: 'o1', is_test: true },
      client: clientWith(null),
    });
    await ready;
    const all = texts(card).join('|');
    expect(all).toContain('Preview the results sheet');
    expect(all).toMatch(/TEST DATA/);
    expect(all).not.toContain('Publish results');
  });

  it('offers Publish when nothing is published, and the sheet link once it is', async () => {
    const real = { id: 'e2', org_id: 'o1', is_test: false };
    const fresh = buildPublishCard({ event: real, client: clientWith(null) });
    await fresh.ready;
    expect(texts(fresh.card)).toContain('Publish results');
    const done = buildPublishCard({
      event: real,
      client: clientWith({ event_id: 'e2', payload: {} }),
    });
    await done.ready;
    expect(done.card.querySelector('a[href="/results/?sheet=e2"]')).not.toBeNull();
    expect(texts(done.card)).toContain('Unpublish');
  });
});
