// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest, SITE } from './handler.js';
import { buildClaimInvite } from './email.js';

const EVENT = '11111111-1111-4111-8111-111111111111';
const TOKEN = 'A'.repeat(43);
const ID1 = '22222222-2222-4222-8222-222222222222';
const ID2 = '33333333-3333-4333-8333-333333333333';

function setup({ begin, sendOk = [true, true], key = 'rk' } = {}) {
  const calls = { rpc: [], fetch: [], log: [] };
  let n = 0;
  const deps = {
    resendApiKey: key,
    createUserClient: (auth) => ({
      rpc: async (name, args) => {
        calls.rpc.push([name, args, auth]);
        if (name === 'claim_invites_begin')
          return (
            begin ?? {
              data: {
                event_name: 'Cup',
                org_name: 'Org',
                items: [
                  { id: ID1, email: 'a@x.test' },
                  { id: ID2, email: 'b@x.test' },
                ],
              },
              error: null,
            }
          );
        return { data: null, error: null };
      },
    }),
    fetch: async (url, init) => {
      calls.fetch.push([url, JSON.parse(init.body)]);
      return { ok: sendOk[n++] !== false, status: 200 };
    },
    log: (level, event, fields) => calls.log.push({ level, event, fields }),
  };
  return { deps, calls };
}
const post = (body, auth = 'Bearer abc') =>
  new Request('https://x.test/f', {
    method: 'POST',
    headers: auth ? { authorization: auth } : {},
    body: JSON.stringify(body),
  });

describe('claim-invite-send', () => {
  it('sends one email per address with the event link built from the site, and nothing the registrant wrote', async () => {
    const { deps, calls } = setup();
    const res = await handleRequest(post({ event_id: EVENT, token: TOKEN }), deps);
    expect(await res.json()).toEqual({ ok: true, sent: 2, failed: 0 });
    expect(calls.rpc[0]).toEqual([
      'claim_invites_begin',
      { p_event_id: EVENT, p_token: TOKEN },
      'Bearer abc',
    ]);
    expect(calls.fetch).toHaveLength(2);
    expect(calls.fetch[0][1].to).toEqual(['a@x.test']);
    expect(calls.fetch[0][1].text).toContain(`${SITE}/id/claim/#event/${TOKEN}`);
  });

  it('releases the registrations whose send failed', async () => {
    const { deps, calls } = setup({ sendOk: [true, false] });
    const res = await handleRequest(post({ event_id: EVENT, token: TOKEN }), deps);
    expect(await res.json()).toEqual({ ok: true, sent: 1, failed: 1 });
    expect(calls.rpc.at(-1)).toEqual([
      'claim_invites_release',
      { p_event_id: EVENT, p_ids: [ID2] },
      'Bearer abc',
    ]);
  });

  it('refuses a bad body, a missing sign-in and a missing key before touching the database', async () => {
    for (const [req, status, key] of [
      [post({ event_id: 'x', token: TOKEN }), 400],
      [post({ event_id: EVENT, token: 'short' }), 400],
      [post({ event_id: EVENT, token: TOKEN }, ''), 401],
      [post({ event_id: EVENT, token: TOKEN }), 500, ''],
    ]) {
      const { deps, calls } = setup({ key: key ?? 'rk' });
      expect((await handleRequest(req, deps)).status).toBe(status);
      expect(calls.rpc).toEqual([]);
    }
  });

  it('maps the database refusals and never logs an address or the token', async () => {
    for (const [error, status] of [
      [{ code: '42501', message: 'nope' }, 403],
      [{ code: 'P0001', hint: 'link_invalid', message: 'x' }, 409],
      [{ code: 'P0001', hint: 'results_not_published', message: 'x' }, 409],
      [{ code: 'XX000', message: `boom ${TOKEN} a@x.test` }, 500],
    ]) {
      const { deps, calls } = setup({ begin: { data: null, error } });
      const res = await handleRequest(post({ event_id: EVENT, token: TOKEN }), deps);
      expect(res.status).toBe(status);
      expect(JSON.stringify(calls.log)).not.toContain(TOKEN);
      expect(calls.fetch).toEqual([]);
    }
  });

  it('the email names the event and link only, and escapes the event name', () => {
    const { html, text, subject } = buildClaimInvite({
      eventName: '<b>Cup</b>',
      orgName: 'Org',
      link: `${SITE}/id/claim/#event/${TOKEN}`,
    });
    expect(html).not.toContain('<b>Cup</b>');
    expect(text).toContain('Open this link');
    expect(subject).toContain('Cup');
  });
});
