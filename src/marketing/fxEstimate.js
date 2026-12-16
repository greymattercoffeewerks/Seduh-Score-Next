// A USD estimate to sit beside a BND price. For estimating only: charges are always in BND.
// The rate comes from our own /api/fx route (worker/fxRoute.js). Any failure means no estimate, never an error.

// 25 BND at 0.78 USD each -> "about USD 19". Whole dollars: an estimate should not look exact.
export function estimateUsd(bnd, usdPerBnd) {
  if (!Number.isFinite(bnd) || !Number.isFinite(usdPerBnd) || usdPerBnd <= 0) return null;
  return `about USD ${Math.round(bnd * usdPerBnd).toLocaleString('en-US')}`;
}

// "BND $25" -> 25; anything without a number -> null.
export function bndAmount(priceText) {
  const m = /BND\s*\$?\s*([\d,]+(?:\.\d+)?)/.exec(priceText ?? '');
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

export async function fetchUsdPerBnd(fetchImpl = fetch) {
  try {
    const res = await fetchImpl('/api/fx', { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const { usdPerBnd } = await res.json();
    return typeof usdPerBnd === 'number' && usdPerBnd > 0 ? usdPerBnd : null;
  } catch {
    return null;
  }
}
