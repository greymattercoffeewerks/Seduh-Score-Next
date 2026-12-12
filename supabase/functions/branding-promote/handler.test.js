// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { handleRequest, FOLDER_LIMIT } from './handler.js';
import { png, jpeg, bytesOf } from './testImages.js';

const ORG = '00000000-0000-0000-0000-0000000000a0';
const OTHER = '00000000-0000-0000-0000-0000000000b0';
const EVENT = '00000000-0000-0000-0000-0000000000e0';
const UPLOAD = '00000000-0000-0000-0000-000000000001';
const PATH = `${ORG}/${UPLOAD}`;
const LOGO = png(512, 512);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Fake dependencies recording every call. `opts` shapes the answers.
function makeDeps(opts = {}) {
  const calls = { rpc: [], adminRpc: [], download: [], upload: [], remove: [], admin: 0 };
  const userClient = {
    auth: {
      getUser: async () =>
        opts.badToken
          ? { data: { user: null }, error: new Error('bad jwt') }
          : { data: { user: { id: 'caller' } }, error: null },
    },
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      if (opts.rpcError) return { data: null, error: new Error('db down: secret detail') };
      return { data: opts.allowed ?? true, error: null };
    },
  };
  const bytes = opts.bytes ?? LOGO;
  const type = opts.type ?? 'image/png';
  const bucket = (id) => ({
    download: async (path) => {
      calls.download.push([id, path]);
      if (opts.missing) return { data: null, error: new Error('not found') };
      return { data: new Blob([bytes], { type }), error: null };
    },
    list: async () => ({ data: opts.existing ?? [], error: opts.listError ?? null }),
    upload: async (path, body, options) => {
      calls.upload.push([id, path, body, options]);
      return { data: {}, error: opts.uploadError ?? null };
    },
    remove: async (paths) => {
      calls.remove.push([id, paths]);
      if (opts.removeThrows && id === 'branding') throw new Error('boom');
      return { data: [], error: null };
    },
  });
  const adminClient = {
    storage: { from: bucket },
    rpc: async (name) => {
      calls.adminRpc.push(name);
      return { data: opts.orphans ?? [], error: null };
    },
  };
  return {
    calls,
    createUserClient: () => userClient,
    createAdminClient: () => {
      calls.admin += 1;
      return adminClient;
    },
  };
}

function post(body, token = 'tok') {
  return new Request('http://f.local/branding-promote', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}
const logo = { orgId: ORG, kind: 'logo', path: PATH };
const banner = { orgId: ORG, kind: 'banner_landscape', eventId: EVENT, path: PATH };

async function run(body, opts, token) {
  const deps = makeDeps(opts);
  const response = await handleRequest(post(body, token), deps);
  return { status: response.status, body: await response.json(), calls: deps.calls };
}

describe('branding-promote', () => {
  it('publishes the checked bytes under their own hash and removes the upload', async () => {
    const { status, body, calls } = await run(logo);
    const name = `${ORG}/${hash(LOGO)}.png`;
    expect([status, body]).toEqual([200, { path: name }]);
    expect(calls.rpc).toEqual([
      ['branding_can_promote', { p_org_id: ORG, p_kind: 'logo', p_event_id: null }],
    ]);
    expect(calls.download).toEqual([['branding-incoming', PATH]]);
    const [[bucket, path, sent, options]] = calls.upload;
    expect([bucket, path]).toEqual(['branding', name]);
    expect(hash(sent)).toBe(hash(LOGO));
    expect(options).toEqual({ contentType: 'image/png', cacheControl: '31536000', upsert: true });
    expect(calls.remove).toEqual([['branding-incoming', [PATH]]]);
  });

  it('asks about the event for a banner', async () => {
    const { status, calls } = await run(banner, { bytes: jpeg(1920, 1080), type: 'image/jpeg' });
    expect(status).toBe(200);
    expect(calls.rpc[0][1]).toEqual({
      p_org_id: ORG,
      p_kind: 'banner_landscape',
      p_event_id: EVENT,
    });
    expect(calls.upload[0][1]).toMatch(new RegExp(`^${ORG}/[0-9a-f]{64}\\.jpg$`));
  });

  it('asks about the event for a sponsor logo, with the logo size rules', async () => {
    const sponsor = { orgId: ORG, kind: 'sponsor_logo', eventId: EVENT, path: PATH };
    const { status, body, calls } = await run(sponsor);
    expect([status, body]).toEqual([200, { path: `${ORG}/${hash(LOGO)}.png` }]);
    expect(calls.rpc[0][1]).toEqual({ p_org_id: ORG, p_kind: 'sponsor_logo', p_event_id: EVENT });
  });

  it('refuses a sponsor logo with no event, before any file is read', async () => {
    const sponsor = { orgId: ORG, kind: 'sponsor_logo', path: PATH };
    const result = await run(sponsor, {}, 'tok');
    expect(result.status).toBe(400);
    expect(result.calls.admin).toBe(0);
  });

  it.each([
    ['no token', logo, {}, '', 401],
    ['a bad token', logo, { badToken: true }, 'tok', 401],
    ['not allowed', logo, { allowed: false }, 'tok', 403],
    ['a database error', logo, { rpcError: true }, 'tok', 500],
    ['an unknown kind', { ...logo, kind: 'constructor' }, {}, 'tok', 400],
    ['another organisation’s upload', { ...logo, path: `${OTHER}/${UPLOAD}` }, {}, 'tok', 400],
    ['a path that climbs', { ...logo, path: `${ORG}/../${OTHER}/${UPLOAD}` }, {}, 'tok', 400],
    ['a banner with no event', { ...banner, eventId: undefined }, {}, 'tok', 400],
    ['a body that is not JSON', 'nope', {}, 'tok', 400],
  ])('refuses %s without ever using the service role', async (_name, body, opts, token, status) => {
    const result = await run(body, opts, token);
    expect(result.status).toBe(status);
    expect(result.calls.admin).toBe(0);
    expect(JSON.stringify(result.body)).not.toContain('secret detail');
  });

  it.each([
    [
      'an SVG labelled PNG',
      logo,
      { bytes: bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>') },
      'not_an_image',
    ],
    ['a JPEG labelled PNG', logo, { bytes: jpeg(10, 10) }, 'not_an_image'],
    ['a logo over 500 KB', logo, { bytes: png(10, 10, { pad: 500 * 1024 }) }, 'too_large'],
    ['a logo wider than 512', logo, { bytes: png(513, 100) }, 'bad_dimensions'],
    [
      'a sponsor logo wider than 512',
      { orgId: ORG, kind: 'sponsor_logo', eventId: EVENT, path: PATH },
      { bytes: png(513, 100) },
      'bad_dimensions',
    ],
    [
      'a sponsor logo over 500 KB',
      { orgId: ORG, kind: 'sponsor_logo', eventId: EVENT, path: PATH },
      { bytes: png(10, 10, { pad: 500 * 1024 }) },
      'too_large',
    ],
    ['a logo taller than 512', logo, { bytes: png(100, 513) }, 'bad_dimensions'],
    [
      'a banner of the right shape but too big',
      banner,
      { bytes: png(3840, 2160) },
      'bad_dimensions',
    ],
    ['a banner of the wrong shape', banner, { bytes: png(1000, 1000) }, 'bad_dimensions'],
    ['a portrait banner sent as landscape', banner, { bytes: png(900, 1600) }, 'bad_dimensions'],
  ])('refuses %s, publishes nothing and frees the upload', async (_name, body, opts, code) => {
    const result = await run(body, opts);
    expect([result.status, result.body.code]).toEqual([422, code]);
    expect(result.calls.upload).toEqual([]);
    expect(result.calls.remove).toEqual([['branding-incoming', [PATH]]]);
  });

  it('says so when the upload has gone', async () => {
    const result = await run(logo, { missing: true });
    expect([result.status, result.calls.upload.length]).toEqual([404, 0]);
  });

  it('refuses a new image once the folder is full, but not the same one again', async () => {
    const full = Array.from({ length: FOLDER_LIMIT }, (_, i) => ({ name: `${i}.png` }));
    const refused = await run(logo, { existing: full });
    expect([refused.status, refused.calls.upload.length]).toEqual([409, 0]);
    expect(refused.calls.remove).toEqual([['branding-incoming', [PATH]]]);
    expect(refused.calls.adminRpc).toEqual(['branding_orphans']);
    expect((await run(logo, { listError: new Error('x') })).status).toBe(500);
    const again = await run(logo, { existing: [...full.slice(1), { name: `${hash(LOGO)}.png` }] });
    expect(again.status).toBe(200);
  });

  it('keeps the upload when publishing fails', async () => {
    const result = await run(logo, { uploadError: new Error('x') });
    expect([result.status, result.calls.remove.length]).toEqual([500, 0]);
  });

  it('sweeps before it looks for the upload, so abandoned files can be cleared', async () => {
    const result = await run(logo, { missing: true });
    expect(result.calls.adminRpc).toEqual(['branding_orphans']);
  });

  it('sweeps what the database lists, bucket by bucket, and a failing sweep does not fail the publish', async () => {
    const orphans = [
      { bucket_id: 'branding-incoming', name: `${OTHER}/${UPLOAD}` },
      { bucket_id: 'branding', name: `${OTHER}/old.png` },
    ];
    const swept = await run(logo, { orphans });
    expect(swept.calls.adminRpc).toEqual(['branding_orphans']);
    expect(swept.calls.remove).toEqual([
      ['branding-incoming', [`${OTHER}/${UPLOAD}`]],
      ['branding', [`${OTHER}/old.png`]],
      ['branding-incoming', [PATH]],
    ]);
    expect((await run(logo, { orphans, removeThrows: true })).status).toBe(200);
  });
});
