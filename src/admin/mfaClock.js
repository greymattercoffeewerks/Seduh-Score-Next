// The second-factor clock (spec 6.2). The database lets an admin call work only for 60 minutes after the last TOTP
// verification (app.require_platform_admin); the signed token says when that was, in its `amr` claim. This reads it
// so the top bar can show the window running down. INFORMATION ONLY: the database still decides, and a clock that is
// wrong (or a token that carries no TOTP entry) changes nothing but what the bar draws.
export const WINDOW_MS = 60 * 60 * 1000;
export const WARN_MS = 5 * 60 * 1000;

function decodePayload(token) {
  try {
    const part = String(token ?? '').split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

// When the newest TOTP verification in the token happened, in ms since the epoch, or null when there is none.
export function totpStartMs(accessToken) {
  const amr = decodePayload(accessToken)?.amr;
  if (!Array.isArray(amr)) return null;
  let newest = null;
  for (const entry of amr) {
    if (entry?.method !== 'totp' || !Number.isFinite(entry.timestamp)) continue;
    if (newest === null || entry.timestamp > newest) newest = entry.timestamp;
  }
  return newest === null ? null : newest * 1000;
}

// Where the window stands at `nowMs`: time left, the share of the window left (0 to 1), "47:12", and the tone.
export function windowState(startMs, nowMs) {
  const remainingMs = Math.min(WINDOW_MS, Math.max(0, startMs + WINDOW_MS - nowMs));
  const seconds = Math.ceil(remainingMs / 1000);
  const clock = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  return {
    remainingMs,
    fraction: remainingMs / WINDOW_MS,
    clock,
    minutes: Math.ceil(remainingMs / 60000),
    over: remainingMs === 0,
    warn: remainingMs > 0 && remainingMs <= WARN_MS,
  };
}
