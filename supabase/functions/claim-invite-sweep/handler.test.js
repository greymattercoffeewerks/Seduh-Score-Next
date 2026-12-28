// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { handleRequest, SITE } from './handler.js';
import { buildPersonalInvite } from './email.js';

const R1 = '22222222-2222-4222-8222-222222222222';
const R2 = '33333333-3333-4333-8333-333333333333';
const L1 = '44444444-4444-4444-8444-444444444444';
const L2 = '55555555-5555-4555-8555-555555555555';
const T1 = 'a'.repeat(43);
const T2 = 'b'.repeat(43);

function setup({ items, sendOk = [true, true], secret = 's3cret', key = 'rk' } = {}) {
  const calls = { rpc: [], fetch: [], log: [] };
  let n = 0;
  const deps = {
    cronSecret: secret,
    resendApiKey: key,
    createAdminClient: () => ({
      rpc: async (name, args) => {
        calls.rpc.push([name, args]);
        if (name === 'claim_invites_sweep_begin')
          return {
            data: {
              items: items ?? [
                {
                  id: R1,
                  email: 'a@x.test',
                  token: T1,
                  link_id: L1,
                  event_name: 'Cup',
                  org_name: 'Org',
                },
                {
                  id: R2,
                  email: 'b@x.test',
                  token: T2,
                  link_id: L2,
                  event_name: 'Cup',
                  org_name: 'Org',
                },
              ],
            },
            error: null,
          };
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
const post = (secret = 's3cret') =>
  new Request('https://x.test/', {
    method: 'POST',
    headers: secret ? { 'x-claim-cron': secret } : {},
  });

describe('claim-invite-sweep', () => {
  it('refuses a call without the scheduler secret, and every call when the secret is not set', async () => {
    const a = setup();
    expect((await handleRequest(post(null), a.deps)).status).toBe(401);
    expect((await handleRequest(post('wrong'), a.deps)).status).toBe(401);
    const b = setup({ secret: '' });
    expect((await handleRequest(post(''), b.deps)).status).toBe(401);
    expect((await handleRequest(post('anything'), b.deps)).status).toBe(401);
    expect(a.calls.rpc.length + b.calls.rpc.length).toBe(0);
  });

  it('refuses a method other than POST', async () => {
    const t = setup();
    const res = await handleRequest(new Request('https://x.test/', { method: 'GET' }), t.deps);
    expect(res.status).toBe(405);
  });

  it('emails each person their own link, marks them done, and revokes nothing when all sends work', async () => {
    const t = setup();
    const res = await handleRequest(post(), t.deps);
    expect(await res.json()).toEqual({ ok: true, sent: 2, failed: 0 });
    expect(t.calls.fetch.map(([, b]) => b.to[0])).toEqual(['a@x.test', 'b@x.test']);
    expect(t.calls.fetch[0][1].text).toContain(`${SITE}/id/claim/#${T1}`);
    expect(t.calls.fetch[1][1].text).toContain(`${SITE}/id/claim/#${T2}`);
    expect(t.calls.rpc.map(([n]) => n)).toEqual([
      'claim_invites_sweep_begin',
      'claim_invites_sweep_done',
    ]);
    expect(t.calls.rpc[1][1]).toEqual({ p_ids: [R1, R2] });
  });

  it('marks only the sent ones done and revokes the link of one whose send failed', async () => {
    const t = setup({ sendOk: [true, false] });
    const res = await handleRequest(post(), t.deps);
    expect(await res.json()).toEqual({ ok: true, sent: 1, failed: 1 });
    expect(t.calls.rpc.find(([n]) => n === 'claim_invites_sweep_done')[1]).toEqual({ p_ids: [R1] });
    expect(t.calls.rpc.find(([n]) => n === 'claim_invites_sweep_revoke')[1]).toEqual({
      p_link_ids: [L2],
    });
  });

  it('never marks done or revokes when nothing was swept', async () => {
    const t = setup({ items: [] });
    expect(await (await handleRequest(post(), t.deps)).json()).toEqual({
      ok: true,
      sent: 0,
      failed: 0,
    });
    expect(t.calls.rpc.map(([n]) => n)).toEqual(['claim_invites_sweep_begin']);
  });

  it('treats a malformed item as failed without sending, and logs no address, token or link', async () => {
    const t = setup({
      items: [{ id: R1, email: 'a@x.test', token: 'short', link_id: L1 }],
    });
    const res = await handleRequest(post(), t.deps);
    expect(await res.json()).toEqual({ ok: true, sent: 0, failed: 1 });
    expect(t.calls.fetch.length).toBe(0);
    const logged = JSON.stringify(t.calls.log);
    expect(logged).not.toMatch(/a@x\.test|short|claim\/#/);
  });

  it('builds the link from the fixed site origin and only uses names and the link in the email', () => {
    const mail = buildPersonalInvite({
      eventName: '<b>Cup</b>',
      orgName: 'Org',
      link: `${SITE}/id/claim/#${T1}`,
    });
    expect(mail.html).not.toContain('<b>Cup</b>');
    expect(mail.html).toContain('&lt;b&gt;Cup&lt;/b&gt;');
    expect(mail.text).toContain('expires in 72 hours');
  });
});
