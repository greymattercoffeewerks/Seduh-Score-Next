// Which Supabase key a billing function uses, in one place.
// Supabase is retiring the legacy anon / service_role keys. Edge Functions now also receive
// SUPABASE_PUBLISHABLE_KEYS and SUPABASE_SECRET_KEYS: JSON objects keyed by the key's name.
// Preference: a key named "billing" (so it can be rotated alone), then "default", then the legacy variable.
// Falling back keeps the functions working before the new keys exist; it never hides a malformed value.
export function pickKey(env, { pool, legacy, preferred = 'billing' }) {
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
export const serviceKey = (env) =>
  pickKey(env, { pool: 'SUPABASE_SECRET_KEYS', legacy: 'SUPABASE_SERVICE_ROLE_KEY' });
export const publicKey = (env) =>
  pickKey(env, {
    pool: 'SUPABASE_PUBLISHABLE_KEYS',
    legacy: 'SUPABASE_ANON_KEY',
    preferred: 'default',
  });
