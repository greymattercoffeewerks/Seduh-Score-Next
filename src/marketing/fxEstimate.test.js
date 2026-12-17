import { describe, expect, it } from 'vitest';
import { bndAmount, estimateUsd, fetchUsdPerBnd } from './fxEstimate.js';
import { showUsdEstimates } from './pricingScreen.js';
import { parseRate, handleFx } from '../../worker/fxRoute.js';

describe('estimateUsd', () => {
  it('rounds to whole dollars and says "about"', () => {
    expect(estimateUsd(25, 0.78)).toBe('about USD 20');
    expect(estimateUsd(500, 0.78)).toBe('about USD 390');
  });
  it('gives nothing for a bad rate', () => {
    expect(estimateUsd(25, 0)).toBeNull();
    expect(estimateUsd(25, NaN)).toBeNull();
  });
});
describe('bndAmount', () => {
  it('reads the number from a price', () => {
    expect(bndAmount('BND $25')).toBe(25);
    expect(bndAmount('Founding rate: BND $400, locked')).toBe(400);
    expect(bndAmount('Free')).toBeNull();
  });
});
describe('fetchUsdPerBnd', () => {
  it('hides the estimate (null) on any failure', async () => {
    expect(
      await fetchUsdPerBnd(async () => {
        throw new Error('x');
      }),
    ).toBeNull();
    expect(await fetchUsdPerBnd(async () => ({ ok: false }))).toBeNull();
    expect(
      await fetchUsdPerBnd(async () => ({ ok: true, json: async () => ({ usdPerBnd: 'no' }) })),
    ).toBeNull();
  });
});
describe('showUsdEstimates', () => {
  const page = () => {
    document.body.innerHTML =
      '<p class="pricing-tier-usd" data-bnd="25" hidden></p><p class="pricing-tier-founding">Founding: BND $400, locked for your first year.</p><p class="pricing-fx-note" hidden></p>';
    return document.body;
  };
  it('reveals estimates when a rate arrives', async () => {
    const root = page();
    await showUsdEstimates(root, async () => 0.78);
    expect(root.querySelector('.pricing-tier-usd').hidden).toBe(false);
    expect(root.querySelector('.pricing-tier-usd').textContent).toBe('about USD 20');
    expect(root.querySelector('.pricing-tier-founding').textContent).toBe(
      'Founding: BND $400, locked for your first year (about USD 312).',
    );
    expect(root.querySelector('.pricing-fx-note').hidden).toBe(false);
  });
  it('leaves everything hidden when there is no rate', async () => {
    const root = page();
    await showUsdEstimates(root, async () => null);
    expect(root.querySelector('.pricing-tier-usd').hidden).toBe(true);
    expect(root.querySelector('.pricing-fx-note').hidden).toBe(true);
  });
});
describe('worker /api/fx', () => {
  const ok = {
    result: 'success',
    rates: { USD: 0.78 },
    time_last_update_utc: 'Tue, 16 Dec 2026 00:00:01 +0000',
  };
  it('accepts a sane rate and rejects a wild one', () => {
    expect(parseRate(ok)).toEqual({ usdPerBnd: 0.78, asOf: ok.time_last_update_utc });
    expect(parseRate({ ...ok, rates: { USD: 50 } })).toBeNull();
    expect(parseRate({ result: 'error' })).toBeNull();
  });
  it('answers 503 when the source is down, and never POST', async () => {
    const req = new Request('https://x.test/api/fx');
    expect(
      (
        await handleFx(
          req,
          async () => {
            throw new Error('down');
          },
          undefined,
        )
      ).status,
    ).toBe(503);
    expect(
      (
        await handleFx(
          req,
          async () => ({ ok: true, json: async () => ({ result: 'error' }) }),
          undefined,
        )
      ).status,
    ).toBe(503);
    expect(
      (await handleFx(new Request('https://x.test/api/fx', { method: 'POST' }), fetch, undefined))
        .status,
    ).toBe(405);
  });
  it('serves a good rate with a one-day cache', async () => {
    const res = await handleFx(
      new Request('https://x.test/api/fx'),
      async () => ({ ok: true, json: async () => ok }),
      undefined,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toContain('max-age=86400');
    expect((await res.json()).usdPerBnd).toBe(0.78);
  });
});
