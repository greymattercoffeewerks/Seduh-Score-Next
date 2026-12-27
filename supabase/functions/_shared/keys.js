// Which Supabase key an Edge Function uses, in one place (every function reads keys through here).
// Supabase is retiring the legacy anon / service_role keys. Edge Functions now also receive
// SUPABASE_PUBLISHABLE_KEYS and SUPABASE_SECRET_KEYS: JSON objects keyed by the key's name.
// Preference: the key named for the function's own area (e.g. "billing", so it can be rotated alone), then "default",
// then the legacy variable.
// Falling back keeps the functions working before the new keys exist; it never hides a malformed value.
export function pickKey(env, { pool, legacy, preferred = 'default' }) {
  const raw = env(pool);
  if (raw) {
    let keys;
    try {
      keys = JSON.parse(raw);
    } catch {
      throw Error('malformed key set');
    }
    const key = keys?.[preferred] || keys?.default;
    if (typeof key === 'string' && key.length > 0) return key;
  }
  const old = env(legacy);
  if (old) return old;
  throw Error('missing key');
}
export const serviceKey = (env, name = 'default') =>
  pickKey(env, {
    pool: 'SUPABASE_SECRET_KEYS',
    legacy: 'SUPABASE_SERVICE_ROLE_KEY',
    preferred: name,
  });
export const publicKey = (env) =>
  pickKey(env, {
    pool: 'SUPABASE_PUBLISHABLE_KEYS',
    legacy: 'SUPABASE_ANON_KEY',
    preferred: 'default',
  });

// Every public key this project accepts from a browser or phone: the publishable keys plus, until they are switched off,
// the legacy anon key, plus whatever the owner lists in PUBLIC_KEYS_EXTRA (public keys only). Used by hasProjectKey below;
// it never reads SUPABASE_SECRET_KEYS or the service-role variable.
function publicKeys(env) {
  const list = [];
  const raw = env('SUPABASE_PUBLISHABLE_KEYS');
  if (raw) {
    try {
      for (const v of Object.values(JSON.parse(raw))) if (typeof v === 'string' && v) list.push(v);
    } catch {
      // A malformed set contributes nothing; the legacy key may still match.
    }
  }
  const legacy = env('SUPABASE_ANON_KEY');
  if (legacy) list.push(legacy);
  // Added 27 Dec 2026: the legacy anon key the clients still send can differ from the SUPABASE_ANON_KEY the runtime injects
  // (found at the live switch: every public door answered 401 invalid_key). PUBLIC_KEYS_EXTRA is an owner-set secret listing
  // more public keys to accept, comma or space separated. Public keys only: the anon key and the publishable keys, never a
  // secret or service key. Remove the old anon key from it when the legacy keys are switched off.
  for (const v of (env('PUBLIC_KEYS_EXTRA') || '').split(/[\s,]+/)) if (v) list.push(v);
  return list;
}

// The gate for the public doors. Supabase's own check (verify_jwt) only understands the legacy JWT keys, so a door that
// anonymous browsers call turns it off and asks here instead: does the request carry one of this project's public keys,
// in the apikey header (what supabase-js sends) or as the Bearer token (what the older clients send)? It proves nothing
// about the person, exactly as before; each function's own checks (token, rate, database) still decide that.
export async function hasProjectKey(req, env) {
  const known = publicKeys(env);
  if (known.length === 0) return false;
  const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const sent = [req.headers.get('apikey') || '', bearer].filter(Boolean);
  const digest = async (v) =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  let ok = false;
  for (const candidate of sent) {
    const d = await digest(candidate);
    for (const key of known) if (same(d, await digest(key))) ok = true;
  }
  return ok;
}

// Wraps a handler. A browser's CORS preflight carries no key, so OPTIONS always passes through to the handler.
export function requireProjectKey(handler, env) {
  return async (req, ...rest) => {
    if (req.method !== 'OPTIONS' && !(await hasProjectKey(req, env))) {
      return new Response(JSON.stringify({ error: 'invalid_key' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      });
    }
    return handler(req, ...rest);
  };
}
