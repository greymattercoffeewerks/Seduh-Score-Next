// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest } from './handler.js';

const TOKEN = 'A'.repeat(43);
const MINTED = 'B'.repeat(43);
const KEY = 'a'.repeat(64);

function setup(
  result = { data: { status: 'ok', token: MINTED }, error: null },
  { throws = false } = {},
) {
  const calls = [];
  const logs = [];
  const deps = {
    createAdminClient: () => ({
      rpc: async (name, args) => {
        calls.push([name, args]);
        if (throws) throw new Error(`boom ${TOKEN}`);
        return result;
      },
    }),
    log: (level, event, fields) => logs.push({ level, event, fields }),
  };
  return { calls, logs, deps };
}
const post = (body) =>
  new Request('https://x.test/f', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

describe('seduh-event-claim', () => {
  it('mints a personal token for a good link and key, and says nothing else', async () => {
    const { deps, calls } = setup();
    const res = await handleRequest(post({ token: TOKEN, key: KEY }), deps);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, token: MINTED });
    expect(calls).toEqual([['seduh_event_claim_mint', { p_token: TOKEN, p_key: KEY }]]);
  });

  it('refuses a token or key of the wrong shape WITHOUT calling the database', async () => {
    for (const body of [
      { token: 'short', key: KEY },
      { token: TOKEN, key: 'zz' },
      { key: KEY },
      [],
    ]) {
      const { deps, calls } = setup();
      const res = await handleRequest(post(body), deps);
      expect([400, 404]).toContain(res.status);
      expect(calls).toEqual([]);
    }
    const { deps, calls } = setup();
    expect((await handleRequest(post('{nope'), deps)).status).toBe(400);
    expect((await handleRequest(new Request('https://x.test/f'), deps)).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it.each([
    ['invalid', 404, 'link_invalid'],
    ['not_found', 404, 'not_found'],
    ['expired', 410, 'link_expired'],
    ['unavailable', 410, 'identity_unavailable'],
    ['claimed', 409, 'identity_claimed'],
    ['waiting', 409, 'claim_pending'],
    ['has_link', 409, 'has_personal_link'],
    ['too_many', 429, 'too_many'],
  ])('maps the database answer %s to %i %s and returns no token', async (status, code, hint) => {
    const { deps } = setup({ data: { status, token: MINTED }, error: null });
    const res = await handleRequest(post({ token: TOKEN, key: KEY }), deps);
    const out = await res.json();
    expect(res.status).toBe(code);
    expect(out.hint).toBe(hint);
    expect(JSON.stringify(out)).not.toContain(MINTED);
  });

  it('answers 500 for an unknown status, a database error or a throw, and never logs a token or key', async () => {
    for (const s of [
      setup({ data: { status: 'weird' }, error: null }),
      setup({ data: null, error: { code: 'XX000', message: `bad ${TOKEN} ${KEY}` } }),
      setup(undefined, { throws: true }),
    ]) {
      const res = await handleRequest(post({ token: TOKEN, key: KEY }), s.deps);
      expect(res.status).toBe(500);
      const dump = JSON.stringify(s.logs) + JSON.stringify(await res.json());
      expect(dump).not.toContain(TOKEN);
      expect(dump).not.toContain(KEY);
    }
  });

  it('refuses an ok answer whose token is not a token', async () => {
    const { deps } = setup({ data: { status: 'ok', token: 'x' }, error: null });
    expect((await handleRequest(post({ token: TOKEN, key: KEY }), deps)).status).toBe(500);
  });
});
