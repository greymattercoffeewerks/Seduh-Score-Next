// @vitest-environment node
// Key choice for the billing functions: new-style keys win, the legacy variable is only a fallback,
// and a broken value refuses instead of silently using something else.
import { it, expect, describe } from 'vitest';
import { pickKey, serviceKey, publicKey, hasProjectKey, requireProjectKey } from './keys.js';
const from = (o) => (n) => o[n];
describe('function key choice', () => {
  it('prefers the key named for the area, then default, over the legacy variable', () => {
    const pool = JSON.stringify({ default: 'sb_secret_d', billing: 'sb_secret_b' });
    expect(
      serviceKey(from({ SUPABASE_SECRET_KEYS: pool, SUPABASE_SERVICE_ROLE_KEY: 'old' }), 'billing'),
    ).toBe('sb_secret_b');
    expect(serviceKey(from({ SUPABASE_SECRET_KEYS: pool }))).toBe('sb_secret_d');
    const onlyDefault = JSON.stringify({ default: 'sb_secret_d' });
    expect(
      serviceKey(from({ SUPABASE_SECRET_KEYS: onlyDefault, SUPABASE_SERVICE_ROLE_KEY: 'old' })),
    ).toBe('sb_secret_d');
  });
  it('falls back to the legacy variable when no new keys exist', () => {
    expect(serviceKey(from({ SUPABASE_SERVICE_ROLE_KEY: 'old' }))).toBe('old');
    expect(publicKey(from({ SUPABASE_ANON_KEY: 'anon' }))).toBe('anon');
  });
  it('reads the publishable key from default', () => {
    const pool = JSON.stringify({ default: 'sb_publishable_x' });
    expect(publicKey(from({ SUPABASE_PUBLISHABLE_KEYS: pool, SUPABASE_ANON_KEY: 'anon' }))).toBe(
      'sb_publishable_x',
    );
  });
  it('refuses a malformed key set instead of using the legacy key', () => {
    expect(() =>
      serviceKey(from({ SUPABASE_SECRET_KEYS: '{oops', SUPABASE_SERVICE_ROLE_KEY: 'old' })),
    ).toThrow();
  });
  it('refuses when nothing is set', () => {
    expect(() => pickKey(from({}), { pool: 'A', legacy: 'B' })).toThrow('missing key');
  });
});

describe('the public-door key gate', () => {
  const env = from({
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_ok' }),
    SUPABASE_ANON_KEY: 'legacy.anon.jwt',
    SUPABASE_SERVICE_ROLE_KEY: 'legacy.service.jwt',
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_x' }),
  });
  const req = (headers, method = 'POST') => new Request('https://x.test', { method, headers });
  it('accepts a publishable key or the legacy anon key, in apikey or as the bearer', async () => {
    expect(await hasProjectKey(req({ apikey: 'sb_publishable_ok' }), env)).toBe(true);
    expect(await hasProjectKey(req({ apikey: 'legacy.anon.jwt' }), env)).toBe(true);
    expect(await hasProjectKey(req({ authorization: 'Bearer legacy.anon.jwt' }), env)).toBe(true);
  });
  it('refuses no key, a wrong key, and never accepts a secret or service key', async () => {
    expect(await hasProjectKey(req({}), env)).toBe(false);
    expect(await hasProjectKey(req({ apikey: 'sb_publishable_nope' }), env)).toBe(false);
    expect(await hasProjectKey(req({ apikey: 'sb_secret_x' }), env)).toBe(false);
    expect(await hasProjectKey(req({ apikey: 'legacy.service.jwt' }), env)).toBe(false);
  });
  it('accepts the anon key clients send when the injected one differs, via PUBLIC_KEYS_EXTRA', async () => {
    // The live switch (27 Dec 2026): the runtime's SUPABASE_ANON_KEY was not the string the site sends.
    const differs = from({
      SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_ok' }),
      SUPABASE_ANON_KEY: 'injected.other.value',
    });
    expect(await hasProjectKey(req({ apikey: 'client.anon.jwt' }), differs)).toBe(false);
    const withExtra = from({
      SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: 'sb_publishable_ok' }),
      SUPABASE_ANON_KEY: 'injected.other.value',
      PUBLIC_KEYS_EXTRA: 'client.anon.jwt, other.anon.jwt',
    });
    expect(await hasProjectKey(req({ apikey: 'client.anon.jwt' }), withExtra)).toBe(true);
    expect(await hasProjectKey(req({ authorization: 'Bearer other.anon.jwt' }), withExtra)).toBe(
      true,
    );
    expect(await hasProjectKey(req({ apikey: 'client.anon.jwt.x' }), withExtra)).toBe(false);
    expect(await hasProjectKey(req({ apikey: '' }), from({ PUBLIC_KEYS_EXTRA: ' , ' }))).toBe(
      false,
    );
  });
  it('refuses everything when the project has no public key configured', async () => {
    expect(await hasProjectKey(req({ apikey: '' }), from({}))).toBe(false);
    expect(await hasProjectKey(req({ apikey: 'undefined' }), from({}))).toBe(false);
  });
  it('wraps a handler: 401 without a key, handler runs with one, preflight always passes', async () => {
    const wrapped = requireProjectKey(async () => new Response('ran'), env);
    const refused = await wrapped(req({}));
    expect(refused.status).toBe(401);
    expect(await refused.json()).toEqual({ error: 'invalid_key' });
    expect(await (await wrapped(req({ apikey: 'sb_publishable_ok' }))).text()).toBe('ran');
    expect(await (await wrapped(req({}, 'OPTIONS'))).text()).toBe('ran');
  });
});
