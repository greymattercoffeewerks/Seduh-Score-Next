// @vitest-environment node
// Key choice for the billing functions: new-style keys win, the legacy variable is only a fallback,
// and a broken value refuses instead of silently using something else.
import { it, expect, describe } from 'vitest';
import { pickKey, serviceKey, publicKey } from './keys.js';
const from = (o) => (n) => o[n];
describe('billing key choice', () => {
  it('prefers a key named billing, then default, over the legacy variable', () => {
    const pool = JSON.stringify({ default: 'sb_secret_d', billing: 'sb_secret_b' });
    expect(serviceKey(from({ SUPABASE_SECRET_KEYS: pool, SUPABASE_SERVICE_ROLE_KEY: 'old' }))).toBe(
      'sb_secret_b',
    );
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
