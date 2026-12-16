// /api/fx: a USD-per-BND rate for ESTIMATES shown beside Brunei dollar prices. Never used to charge anyone.
// Free, keyless source (open.er-api.com, daily rates; it asks for attribution, shown on the pricing page). The
// browser calls this same-origin route, so the site's CSP is unchanged and no secret or third-party call is in the page.
// The rate is cached at Cloudflare's edge for a day; any failure answers 503 and the page quietly shows no estimate.
export const FX_PATH = '/api/fx';
const SOURCE = 'https://open.er-api.com/v6/latest/BND';
const MAX_AGE = 86400;

export const isFxPath = (pathname) => pathname === FX_PATH;

// Returns { usdPerBnd, asOf } or null when the payload is not a sane rate.
export function parseRate(payload) {
  const rate = payload?.rates?.USD;
  if (payload?.result !== 'success' || typeof rate !== 'number' || !(rate > 0.2 && rate < 5))
    return null;
  const asOf =
    typeof payload.time_last_update_utc === 'string' ? payload.time_last_update_utc : null;
  return { usdPerBnd: rate, asOf };
}

export async function handleFx(request, fetchImpl = fetch, cache = globalThis.caches?.default) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  }
  const key = new Request(new URL(FX_PATH, request.url).toString());
  const hit = cache ? await cache.match(key) : undefined;
  if (hit) return hit;
  try {
    const upstream = await fetchImpl(SOURCE, { headers: { Accept: 'application/json' } });
    const rate = upstream.ok ? parseRate(await upstream.json()) : null;
    if (!rate) return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    const res = new Response(JSON.stringify(rate), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${MAX_AGE}`,
      },
    });
    if (cache) await cache.put(key, res.clone());
    return res;
  } catch {
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
