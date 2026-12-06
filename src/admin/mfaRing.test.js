import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountMfaRing } from './mfaRing.js';

const token = (amr) => {
  const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, '');
  return `${b64({})}.${b64({ amr })}.s`;
};
const clientWith = (access) => ({
  auth: {
    getSession: async () => ({ data: { session: access ? { access_token: access } : null } }),
  },
});
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('the second-factor ring', () => {
  let ring;
  afterEach(() => {
    ring?.destroy();
    vi.useRealTimers();
  });

  it('stays hidden when the token carries no TOTP time', async () => {
    ring = mountMfaRing({ client: clientWith(token([{ method: 'password', timestamp: 1 }])) });
    await flush();
    expect(ring.node.hidden).toBe(true);
  });

  it('shows the time left, with the time as its accessible name, and the text hidden from it', async () => {
    const start = 1_000_000;
    ring = mountMfaRing({
      client: clientWith(token([{ method: 'totp', timestamp: start }])),
      now: () => start * 1000 + 12 * 60 * 1000 + 48 * 1000,
    });
    await flush();
    expect(ring.node.hidden).toBe(false);
    expect(ring.node.querySelector('.adm-ring-text').textContent).toBe('Verified · 47:12 left');
    expect(ring.node.getAttribute('aria-label')).toBe('Second factor verified, 48 minutes left');
    expect(ring.node.dataset.tone).toBe('ok');
  });

  it('warns at five minutes, then calls onExpired exactly once at zero', async () => {
    vi.useFakeTimers();
    const start = 1_000_000;
    let nowMs = start * 1000 + 56 * 60 * 1000;
    const onExpired = vi.fn();
    ring = mountMfaRing({
      client: clientWith(token([{ method: 'totp', timestamp: start }])),
      onExpired,
      now: () => nowMs,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ring.node.dataset.tone).toBe('warn');
    expect(ring.node.querySelector('.adm-ring-text').textContent).toContain('Verify again soon');
    nowMs = start * 1000 + 60 * 60 * 1000 + 1000;
    await vi.advanceTimersByTimeAsync(3000);
    expect(ring.node.dataset.tone).toBe('over');
    expect(onExpired).toHaveBeenCalledTimes(1);
  });

  it('draws nothing after destroy, whatever the session read answers late', async () => {
    ring = mountMfaRing({ client: clientWith(token([{ method: 'totp', timestamp: 1 }])) });
    ring.destroy();
    await flush();
    expect(ring.node.hidden).toBe(true);
  });

  it('only says so when the window is already over at the first draw (a fast clock): no console re-check, so no loop', async () => {
    vi.useFakeTimers();
    const onExpired = vi.fn();
    ring = mountMfaRing({
      client: clientWith(token([{ method: 'totp', timestamp: 1000 }])),
      onExpired,
      now: () => 1000 * 1000 + 61 * 60 * 1000,
    });
    await vi.advanceTimersByTimeAsync(5000);
    expect(ring.node.dataset.tone).toBe('over');
    expect(onExpired).not.toHaveBeenCalled();
  });
});
