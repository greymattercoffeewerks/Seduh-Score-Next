// The Approve route's own decisions: what it refuses before it ever calls Supabase, what it forwards, and what it hands back.
import { generateKeyPairSync, createSign } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { handleApprove, verifyAccessToken } from './adminApi.js';

const TEAM = 'acme.cloudflareaccess.com';
const AUD = 'aud-123';
const RESULT = '11111111-1111-4111-8111-111111111111';
let privateKey;
let jwk;
const b64 = (obj) =>
  Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)).toString('base64url');

function token(over = {}, kid = 'k1') {
  const head = b64({ alg: 'RS256', kid });
  const body = b64({
    aud: [AUD],
    iss: `https://${TEAM}`,
    exp: Math.floor(Date.now() / 1000) + 600,
    ...over,
  });
  const sig = createSign('RSA-SHA256')
    .update(`${head}.${body}`)
    .sign(privateKey)
    .toString('base64url');
  return `${head}.${body}.${sig}`;
}
const env = {
  CF_ACCESS_TEAM_DOMAIN: TEAM,
  CF_ACCESS_AUD: AUD,
  SEDUH_EDGE_KEY: 'edge-secret',
  SUPABASE_URL: 'https://db.test',
  SUPABASE_ANON_KEY: 'anon',
};
const BEARER = `Bearer ${'a'.repeat(40)}`;

beforeAll(() => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  privateKey = pair.privateKey;
  jwk = { ...pair.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' };
});

function request({
  method = 'POST',
  headers = {},
  body = { result_id: RESULT, expect_create: 2, expect_link: 3 },
} = {}) {
  return new Request('https://example.test/admin/api/seduh-feed-approve', {
    method,
    headers: {
      Origin: 'https://example.test',
      'Content-Type': 'application/json',
      Authorization: BEARER,
      'Cf-Access-Jwt-Assertion': token(),
      ...headers,
    },
    body: method === 'POST' ? JSON.stringify(body) : undefined,
  });
}
function upstream(status, payload) {
  return vi.fn(async (url) => {
    if (String(url).includes('/cdn-cgi/access/certs'))
      return new Response(JSON.stringify({ keys: [jwk] }));
    return new Response(JSON.stringify(payload), { status });
  });
}
const hintOf = async (res) => (await res.json()).hint;

describe('verifyAccessToken', () => {
  it('accepts a token signed for this application and refuses every other kind', async () => {
    const f = upstream(200, {});
    expect(await verifyAccessToken(token(), env, f)).toBe(true);
    expect(await verifyAccessToken(token({ aud: ['other'] }), env, f)).toBe(false);
    expect(await verifyAccessToken(token({ iss: 'https://evil.example' }), env, f)).toBe(false);
    expect(await verifyAccessToken(token({ exp: 1 }), env, f)).toBe(false);
    expect(await verifyAccessToken(token({}, 'unknown-kid'), env, f)).toBe(false);
    const tampered = token().split('.');
    tampered[1] = b64({ aud: [AUD], iss: `https://${TEAM}`, exp: 9999999999, email: 'x@y.z' });
    expect(await verifyAccessToken(tampered.join('.'), env, f)).toBe(false);
    expect(await verifyAccessToken('not.a.jwt', env, f)).toBe(false);
    expect(await verifyAccessToken(undefined, env, f)).toBe(false);
  });
});

describe('handleApprove', () => {
  it('refuses before calling Supabase: wrong method, no config, bad origin, no Access token, no login, bad body', async () => {
    const f = upstream(200, {});
    expect((await handleApprove(request({ method: 'GET' }), env, f)).status).toBe(405);
    expect(await hintOf(await handleApprove(request(), { ...env, SEDUH_EDGE_KEY: '' }, f))).toBe(
      'not_configured',
    );
    expect(
      await hintOf(
        await handleApprove(request({ headers: { Origin: 'https://evil.test' } }), env, f),
      ),
    ).toBe('bad_origin');
    expect(
      await hintOf(
        await handleApprove(request({ headers: { 'Cf-Access-Jwt-Assertion': '' } }), env, f),
      ),
    ).toBe('access_required');
    expect(
      await hintOf(await handleApprove(request({ headers: { Authorization: 'x' } }), env, f)),
    ).toBe('login_required');
    expect(
      await hintOf(
        await handleApprove(
          request({ body: { result_id: 'nope', expect_create: 1, expect_link: 1 } }),
          env,
          f,
        ),
      ),
    ).toBe('bad_request');
    expect(
      await hintOf(
        await handleApprove(
          request({ body: { result_id: RESULT, expect_create: -1, expect_link: 1 } }),
          env,
          f,
        ),
      ),
    ).toBe('bad_request');
    expect(f.mock.calls.some(([u]) => String(u).includes('/rest/v1/'))).toBe(false);
  });

  it('forwards the admin login and the edge key, and returns only the two counts', async () => {
    const f = upstream(200, { identities_created: 2, people_linked: 3, secret: 'x' });
    const res = await handleApprove(request(), env, f);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ identities_created: 2, people_linked: 3 });
    const [url, init] = f.mock.calls.find(([u]) => String(u).includes('/rest/v1/'));
    expect(url).toBe('https://db.test/rest/v1/rpc/admin_seduh_feed_approve');
    expect(init.headers.Authorization).toBe(BEARER);
    expect(init.headers['x-seduh-edge-key']).toBe('edge-secret');
    expect(JSON.parse(init.body)).toEqual({
      p_result_id: RESULT,
      p_expect_create: 2,
      p_expect_link: 3,
    });
  });

  it('an upstream gateway failure with no usable body comes back as a status with no hint', async () => {
    const f = vi.fn(async (url) =>
      String(url).includes('/cdn-cgi/access/certs')
        ? new Response(JSON.stringify({ keys: [jwk] }))
        : new Response('<html>bad gateway</html>', { status: 502 }),
    );
    const res = await handleApprove(request(), env, f);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({});
  });

  it('passes a refusal on as a status and a stable hint only', async () => {
    const f = upstream(403, { hint: 'admin_mfa_required', message: 'secret words', details: 'x' });
    const res = await handleApprove(request(), env, f);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ hint: 'admin_mfa_required' });
  });
});
