// Signing in to the organiser console by an emailed six-digit code, the alternative to a password (January 2027).
// No DOM and no client construction. It can only sign in a login that already exists: `shouldCreateUser: false`.
// Asking for a code gives the same answer for any address, so the screen cannot be used to find out who has a login.
import { raceTimeout, DEFAULT_LOAD_TIMEOUT_MS } from './timeout.js';

export const CODE_PATTERN = /^\d{6}$/;

/** { ok: true } for any address that was accepted by the server, or { ok: false, kind: 'timeout' | 'offline' }. */
export async function requestLoginCode(
  client,
  email,
  { timeoutMs = DEFAULT_LOAD_TIMEOUT_MS } = {},
) {
  try {
    const { error } = await raceTimeout(
      client.auth.signInWithOtp({ email, options: { shouldCreateUser: false } }),
      timeoutMs,
    );
    // A refusal for an unknown address or a mail problem is shown as the same neutral success. Only a
    // request that never reached the server is reported.
    if (error?.status === 429) return { ok: false, kind: 'rate_limit' };
    if (error && (error.status === 0 || error.status === undefined))
      return { ok: false, kind: 'offline' };
    return { ok: true };
  } catch (thrown) {
    return { ok: false, kind: thrown?.timedOut ? 'timeout' : 'offline' };
  }
}

/** { ok: true } when signed in, else { ok: false, kind: 'invalid' | 'rate_limit' | 'timeout' | 'offline' }. */
export async function verifyLoginCode(
  client,
  email,
  code,
  { timeoutMs = DEFAULT_LOAD_TIMEOUT_MS } = {},
) {
  try {
    const { error } = await raceTimeout(
      client.auth.verifyOtp({ email, token: code, type: 'email' }),
      timeoutMs,
    );
    if (!error) return { ok: true };
    if (error.status === 429) return { ok: false, kind: 'rate_limit' };
    if (error.status === 0 || error.status === undefined) return { ok: false, kind: 'offline' };
    return { ok: false, kind: 'invalid' };
  } catch (thrown) {
    return { ok: false, kind: thrown?.timedOut ? 'timeout' : 'offline' };
  }
}
