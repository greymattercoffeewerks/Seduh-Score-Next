// The console's Approve route: POST /admin/api/seduh-feed-approve.
//
// WHY A WORKER. Cloudflare Access guards the /admin PAGE, but the console's browser code talks to Supabase directly, so a
// stolen Supabase login could skip Access. Approve therefore goes through here: this route sits under /admin (Access covers
// it and adds the Cf-Access-Jwt-Assertion header), the Worker verifies that Access token itself, and only then calls Supabase
// with the admin's own login PLUS a secret header (x-seduh-edge-key). The database refuses Approve without a header whose
// hash it holds (app.require_edge_gate), so a call that bypasses this route fails there. The server stays the sole authority:
// the admin gate, the MFA freshness, the owner's switch and the plan check all run in the database function.
//
// Secrets and settings (Worker variables, never in the repo): CF_ACCESS_TEAM_DOMAIN (e.g. "acme.cloudflareaccess.com"),
// CF_ACCESS_AUD (the "Seduh admin" application's AUD tag), SEDUH_EDGE_KEY (secret; its sha256 hex is stored in
// app.seduh_feed_mode.console_gate_hash), SUPABASE_URL, SUPABASE_ANON_KEY. Anything missing answers 503 not_configured.
export const APPROVE_PATH = '/admin/api/seduh-feed-approve';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BODY = 1024;
const JWKS_TTL_MS = 10 * 60 * 1000;
let jwksCache = { host: '', at: 0, keys: null };

export const isApprovePath = (pathname) => pathname === APPROVE_PATH;

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
const fail = (status, hint) => reply(status, { hint });

function b64urlToBytes(text) {
  const padded = text
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(text.length / 4) * 4, '=');
  const raw = atob(padded);
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}
const b64urlToJson = (text) => JSON.parse(new TextDecoder().decode(b64urlToBytes(text)));

async function loadKeys(host, fetchImpl) {
  if (jwksCache.host === host && jwksCache.keys && Date.now() - jwksCache.at < JWKS_TTL_MS)
    return jwksCache.keys;
  const response = await fetchImpl(`https://${host}/cdn-cgi/access/certs`);
  if (!response.ok) throw new Error('certs');
  const { keys } = await response.json();
  if (!Array.isArray(keys)) throw new Error('certs');
  jwksCache = { host, at: Date.now(), keys };
  return keys;
}

// True only for a token Cloudflare Access signed for THIS application, not expired, from this team. Never throws.
export async function verifyAccessToken(
  token,
  env,
  fetchImpl = fetch,
  nowSecs = Math.floor(Date.now() / 1000),
) {
  try {
    if (typeof token !== 'string') return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const header = b64urlToJson(parts[0]);
    const claims = b64urlToJson(parts[1]);
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return false;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(env.CF_ACCESS_AUD)) return false;
    if (claims.iss !== `https://${env.CF_ACCESS_TEAM_DOMAIN}`) return false;
    if (!Number.isFinite(claims.exp) || claims.exp <= nowSecs) return false;
    if (Number.isFinite(claims.nbf) && claims.nbf > nowSecs + 60) return false;
    const keys = await loadKeys(env.CF_ACCESS_TEAM_DOMAIN, fetchImpl);
    const jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      b64urlToBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return false;
  }
}

const configured = (env) =>
  [
    'CF_ACCESS_TEAM_DOMAIN',
    'CF_ACCESS_AUD',
    'SEDUH_EDGE_KEY',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
  ].every((name) => typeof env?.[name] === 'string' && env[name] !== '');

export async function handleApprove(request, env, fetchImpl = fetch) {
  if (request.method !== 'POST') return fail(405, 'method_not_allowed');
  if (!configured(env)) return fail(503, 'not_configured');
  // same-origin only: a page on another site cannot make the admin's browser post here
  const origin = request.headers.get('Origin');
  if (origin !== new URL(request.url).origin) return fail(403, 'bad_origin');
  // Access has already let this request in (the route is under /admin); the Worker checks the token itself rather than trusting
  // that the route was configured
  if (!(await verifyAccessToken(request.headers.get('Cf-Access-Jwt-Assertion'), env, fetchImpl))) {
    return fail(401, 'access_required');
  }
  const auth = request.headers.get('Authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9._~+/=-]{20,4096}$/.test(auth)) return fail(401, 'login_required');
  if (!(request.headers.get('Content-Type') ?? '').startsWith('application/json'))
    return fail(415, 'bad_request');
  const text = await request.text();
  if (text.length > MAX_BODY) return fail(413, 'bad_request');
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return fail(400, 'bad_request');
  }
  const { result_id: resultId, expect_create: create, expect_link: link } = body ?? {};
  const count = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000;
  if (typeof resultId !== 'string' || !UUID.test(resultId) || !count(create) || !count(link)) {
    return fail(400, 'bad_request');
  }

  let upstream;
  try {
    upstream = await fetchImpl(`${env.SUPABASE_URL}/rest/v1/rpc/admin_seduh_feed_approve`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: env.SUPABASE_ANON_KEY,
        Authorization: auth,
        'x-seduh-edge-key': env.SEDUH_EDGE_KEY,
      },
      body: JSON.stringify({ p_result_id: resultId, p_expect_create: create, p_expect_link: link }),
    });
  } catch {
    return fail(502, 'upstream_unreachable');
  }
  // Pass on only what the console reads: the status, and a stable hint or the two counts. Never the upstream text or headers.
  let payload = null;
  try {
    payload = await upstream.json();
  } catch {
    // not JSON
  }
  if (upstream.ok) {
    return reply(200, {
      identities_created: Number(payload?.identities_created) || 0,
      people_linked: Number(payload?.people_linked) || 0,
    });
  }
  const hint =
    typeof payload?.hint === 'string' && /^[a-z_]{1,40}$/.test(payload.hint)
      ? payload.hint
      : undefined;
  return reply(upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502, { hint });
}
