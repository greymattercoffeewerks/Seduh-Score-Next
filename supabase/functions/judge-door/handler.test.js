// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { handleRequest } from './handler.js';

const TOKEN = 'T'.repeat(43);
const DEVICE = 'D'.repeat(43);
const UNIT = '11111111-1111-4111-8111-111111111111';
const OP = '22222222-2222-4222-8222-222222222222';
// every secret, name and answer in the fixtures carries this, so a log line that repeats one is caught
const CANARY = 'CANARYvalue';

const hex = (text) => '\\x' + createHash('sha256').update(text).digest('hex');

function makeDeps(opts = {}) {
  const calls = { rpc: [], log: [] };
  return {
    calls,
    deps: {
      hits: new Map(),
      now: () => opts.now ?? 1_000_000,
      admin: {
        rpc: async (name, args) => {
          calls.rpc.push([name, args]);
          if (opts.throws) throw new Error('network ' + CANARY);
          if (opts.error) return { data: null, error: opts.error };
          return { data: opts.data ?? { ok: true }, error: null };
        },
      },
      log: (level, event, fields) => calls.log.push({ level, event, ...fields }),
    },
  };
}

const post = (body, headers = {}, method = 'POST') =>
  new Request('http://x/judge-door', {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
  });
const ok = (extra) => ({ action: 'me', token: TOKEN, device_secret: DEVICE, ...extra });
const run = async (body, opts, headers) => {
  const { deps, calls } = makeDeps(opts);
  const res = await handleRequest(post(body, headers), deps);
  return { res, calls, body: await res.json().catch(() => null) };
};

describe('judge-door: the request', () => {
  it('answers a preflight and refuses anything but POST', async () => {
    const { deps } = makeDeps();
    expect((await handleRequest(post('', {}, 'OPTIONS'), deps)).status).toBe(204);
    expect((await handleRequest(post('', {}, 'GET'), deps)).status).toBe(405);
  });

  it('refuses a body that is too large, not JSON, or not an object', async () => {
    expect((await run('x'.repeat(16 * 1024 + 1))).res.status).toBe(413);
    expect((await run('not json')).res.status).toBe(400);
    expect((await run('[1]')).res.status).toBe(400);
  });

  it('never caches and sends the CORS headers', async () => {
    const { res } = await run(ok());
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('an unknown action is a bad request and calls nothing', async () => {
    const r = await run(ok({ action: 'delete_everything' }));
    expect(r.res.status).toBe(400);
    expect(r.calls.rpc).toEqual([]);
  });
});

describe('judge-door: identity problems all look the same', () => {
  const same = { error: 'pass_unavailable' };

  it('a malformed token or device secret is pass_unavailable, and the database is never asked', async () => {
    for (const bad of [
      { token: 'short' },
      { token: TOKEN + 'x' },
      { token: 'T'.repeat(42) + '+' },
      { token: 123 },
      { token: undefined },
      { device_secret: 'short' },
      { device_secret: undefined },
    ]) {
      const r = await run(ok(bad));
      expect(r.res.status).toBe(401);
      expect(r.body).toEqual(same);
      expect(r.calls.rpc).toEqual([]);
    }
  });

  it('a malformed secret answers exactly like an unknown pass', async () => {
    const malformed = await run(ok({ token: 'nope' }));
    const unknown = await run(ok(), {
      error: { code: '28000', hint: 'pass_unavailable', message: 'pass_unavailable' },
    });
    expect(malformed.res.status).toBe(unknown.res.status);
    expect(malformed.body).toEqual(unknown.body);
  });

  it('the database refusing the pass is 401 pass_unavailable with no reason', async () => {
    const r = await run(ok(), {
      error: { code: '28000', hint: 'pass_unavailable', message: 'secret reason ' + CANARY },
    });
    expect(r.res.status).toBe(401);
    expect(r.body).toEqual(same);
    expect(JSON.stringify(r.body)).not.toContain(CANARY);
  });
});

describe('judge-door: what is sent to the database', () => {
  it('hashes the token and the device secret and never sends them raw', async () => {
    const r = await run(ok());
    const [name, args] = r.calls.rpc[0];
    expect(name).toBe('judge_door_me');
    expect(args.p_token_hash).toBe(hex(TOKEN));
    expect(args.p_device_hash).toBe(hex('judge-device:' + DEVICE));
    expect(JSON.stringify(args)).not.toContain(TOKEN);
    expect(JSON.stringify(args)).not.toContain(DEVICE);
  });

  it('claim passes the label, and refuses one over 40 characters', async () => {
    const r = await run(ok({ action: 'claim', device_label: 'Front phone' }));
    expect(r.calls.rpc[0]).toEqual([
      'judge_door_claim',
      {
        p_token_hash: hex(TOKEN),
        p_device_hash: hex('judge-device:' + DEVICE),
        p_label: 'Front phone',
      },
    ]);
    expect((await run(ok({ action: 'claim' }))).calls.rpc[0][1].p_label).toBeNull();
    const long = await run(ok({ action: 'claim', device_label: 'x'.repeat(41) }));
    expect(long.res.status).toBe(400);
    expect(long.calls.rpc).toEqual([]);
  });

  it('submit and save_draft pass exactly the named fields', async () => {
    const answers = { clean: 7 };
    const submit = await run(
      ok({
        action: 'submit',
        operation_id: OP,
        unit_id: UNIT,
        subject_key: 'bean-7',
        answers,
        extra: 'ignored',
      }),
    );
    expect(submit.calls.rpc[0][0]).toBe('judge_door_submit');
    expect(Object.keys(submit.calls.rpc[0][1]).sort()).toEqual([
      'p_answers',
      'p_device_hash',
      'p_operation_id',
      'p_subject_key',
      'p_token_hash',
      'p_unit_id',
    ]);
    expect(submit.calls.rpc[0][1].p_subject_key).toBe('bean-7');
    const draft = await run(
      ok({
        action: 'save_draft',
        operation_id: OP,
        unit_id: UNIT,
        subject_key: 'bean-7',
        client_seq: 3,
        answers,
        extra: 'ignored',
      }),
    );
    expect(draft.calls.rpc[0][0]).toBe('judge_door_save_draft');
    expect(Object.keys(draft.calls.rpc[0][1]).sort()).toEqual([
      'p_answers',
      'p_client_seq',
      'p_device_hash',
      'p_operation_id',
      'p_subject_key',
      'p_token_hash',
      'p_unit_id',
    ]);
    expect(draft.calls.rpc[0][1]).toMatchObject({
      p_operation_id: OP,
      p_unit_id: UNIT,
      p_subject_key: 'bean-7',
      p_client_seq: 3,
      p_answers: answers,
    });
  });

  it('refuses a malformed unit_id on submit and a client_seq beyond int32, with no database call', async () => {
    const bad = await run(
      ok({
        action: 'submit',
        operation_id: OP,
        unit_id: 'nope',
        subject_key: 'bean-7',
        answers: {},
      }),
    );
    expect(bad.res.status).toBe(400);
    expect(bad.calls.rpc).toHaveLength(0);
    const big = await run(
      ok({
        action: 'save_draft',
        operation_id: OP,
        unit_id: UNIT,
        subject_key: 'bean-7',
        client_seq: 2147483648,
        answers: {},
      }),
    );
    expect(big.res.status).toBe(400);
    expect(big.calls.rpc).toHaveLength(0);
    const edge = await run(
      ok({
        action: 'save_draft',
        operation_id: OP,
        unit_id: UNIT,
        subject_key: 'bean-7',
        client_seq: 2147483647,
        answers: {},
      }),
    );
    expect(edge.calls.rpc).toHaveLength(1);
  });

  it('accepts a 40-character device label and refuses 41', async () => {
    const okRun = await run(ok({ action: 'claim', device_label: 'x'.repeat(40) }));
    expect(okRun.calls.rpc[0][1].p_label).toBe('x'.repeat(40));
    const tooLong = await run(ok({ action: 'claim', device_label: 'x'.repeat(41) }));
    expect(tooLong.res.status).toBe(400);
  });

  it('caps a refusal at 50 problems with short codes and paths', async () => {
    const many = Array.from({ length: 51 }, (_, i) => ({
      code: 'c'.repeat(60),
      path: 'p'.repeat(100) + i,
    }));
    const { body } = await run(
      ok({ action: 'submit', operation_id: OP, unit_id: UNIT, subject_key: 'bean-7', answers: {} }),
      { error: { hint: 'sheet_invalid', details: JSON.stringify(many) } },
    );
    expect(body.problems).toHaveLength(50);
    expect(body.problems[0].code).toHaveLength(40);
    expect(body.problems[0].path).toHaveLength(80);
  });

  it('counts the body in bytes: multi-byte text over 16 KB is refused', async () => {
    const { res, calls } = await run(ok({ action: 'me', pad: '€'.repeat(6000) }));
    expect(res.status).toBe(413);
    expect(calls.rpc).toHaveLength(0);
  });

  it('with no cf-connecting-ip the per-IP limit is skipped, so judges sharing "unknown" are not locked out', async () => {
    const { deps, calls } = makeDeps();
    for (let i = 0; i < 70; i++) {
      const t = ('' + i).padStart(43, 'A');
      const res = await handleRequest(
        post({ token: t, device_secret: DEVICE, action: 'me' }),
        deps,
      );
      expect(res.status).toBe(200);
    }
    expect(calls.rpc).toHaveLength(70);
  });

  it('ignores a client-set x-forwarded-for for the per-IP limit', async () => {
    const { deps } = makeDeps();
    let last;
    for (let i = 0; i < 70; i++) {
      const t = ('' + i).padStart(43, 'A');
      last = await handleRequest(
        post({ token: t, device_secret: DEVICE, action: 'me' }, { 'x-forwarded-for': '9.9.9.9' }),
        deps,
      );
    }
    expect(last.status).toBe(200);
  });

  it('head_view takes an optional unit', async () => {
    expect((await run(ok({ action: 'head_view' }))).calls.rpc[0][1].p_unit_id).toBeNull();
    expect((await run(ok({ action: 'head_view', unit_id: UNIT }))).calls.rpc[0][1].p_unit_id).toBe(
      UNIT,
    );
    expect((await run(ok({ action: 'head_view', unit_id: 'nope' }))).res.status).toBe(400);
  });

  it('malformed write arguments are a bad request and call nothing', async () => {
    const good = {
      action: 'submit',
      operation_id: OP,
      unit_id: UNIT,
      subject_key: 'bean-7',
      answers: {},
    };
    for (const bad of [
      { operation_id: 'x' },
      { unit_id: 'x' },
      { subject_key: '' },
      { subject_key: 'k'.repeat(41) },
      { answers: [] },
      { answers: 'x' },
      { answers: undefined },
    ]) {
      const r = await run(ok({ ...good, ...bad }));
      expect(r.res.status).toBe(400);
      expect(r.calls.rpc).toEqual([]);
    }
    for (const bad of [
      { client_seq: -1 },
      { client_seq: 1.5 },
      { client_seq: '2' },
      { client_seq: undefined },
    ]) {
      const r = await run(ok({ ...good, action: 'save_draft', ...bad }));
      expect(r.res.status).toBe(400);
    }
  });

  it('a successful answer is passed on unchanged', async () => {
    const data = { submitted: true, version: 2 };
    const r = await run(
      ok({ action: 'submit', operation_id: OP, unit_id: UNIT, subject_key: 'bean-7', answers: {} }),
      { data },
    );
    expect(r.res.status).toBe(200);
    expect(r.body).toEqual(data);
  });
});

describe('judge-door: the head judge reopens a sheet', () => {
  const reopen = (extra) =>
    ok({
      action: 'reopen',
      operation_id: OP,
      unit_id: UNIT,
      subject_key: 'bean-7',
      seat: 2,
      reason: 'Re-taste the left cup',
      ...extra,
    });

  it('passes exactly the named fields to the one database function', async () => {
    const r = await run(reopen({ extra: 'ignored', p_target_seat: 9 }));
    expect(r.res.status).toBe(200);
    expect(r.calls.rpc).toEqual([
      [
        'judge_door_reopen_seat',
        {
          p_token_hash: hex(TOKEN),
          p_device_hash: hex('judge-device:' + DEVICE),
          p_operation_id: OP,
          p_unit_id: UNIT,
          p_subject_key: 'bean-7',
          p_target_seat: 2,
          p_reason: 'Re-taste the left cup',
        },
      ],
    ]);
  });

  it.each([
    ['a seat of 0', { seat: 0 }],
    ['a seat of 10', { seat: 10 }],
    ['a fractional seat', { seat: 1.5 }],
    ['a seat as text', { seat: '2' }],
    ['no seat', { seat: undefined }],
    ['an empty reason', { reason: '' }],
    ['a blank reason', { reason: '   ' }],
    ['a reason that is not text', { reason: 5 }],
    ['a reason of 201 characters', { reason: 'x'.repeat(201) }],
    ['a malformed operation id', { operation_id: 'nope' }],
    ['a malformed unit id', { unit_id: 'nope' }],
    ['no subject', { subject_key: undefined }],
    ['a subject over 40 characters', { subject_key: 's'.repeat(41) }],
  ])('refuses %s with no database call', async (_name, extra) => {
    const r = await run(reopen(extra));
    expect(r.res.status).toBe(400);
    expect(r.body).toEqual({ error: 'bad_request' });
    expect(r.calls.rpc).toEqual([]);
  });

  it('accepts the boundary values: seats 1 and 9, a 40-character subject, a 200-character reason', async () => {
    for (const extra of [
      { seat: 1 },
      { seat: 9 },
      { subject_key: 's'.repeat(40) },
      { reason: 'x'.repeat(200) },
    ])
      expect((await run(reopen(extra))).res.status).toBe(200);
  });

  it('counts the reason in characters, not bytes: 200 emoji pass, 201 do not', async () => {
    expect((await run(reopen({ reason: '\u{1F600}'.repeat(200) }))).res.status).toBe(200);
    expect((await run(reopen({ reason: '\u{1F600}'.repeat(201) }))).res.status).toBe(400);
  });

  it.each([
    ['grant_required', 403],
    ['device_not_approved', 403],
    ['unit_confirmed', 409],
    ['unit_not_found', 404],
    ['subject_not_found', 404],
    ['seat_not_found', 404],
    ['sheet_not_found', 404],
    ['reason_required', 400],
  ])('the database answer %s is %i with only its name', async (hint, status) => {
    const r = await run(reopen(), {
      error: { code: 'P0001', hint, message: 'internal ' + CANARY, details: CANARY },
    });
    expect(r.res.status).toBe(status);
    expect(r.body).toEqual({ error: hint });
    expect(JSON.stringify(r.body)).not.toContain(CANARY);
  });

  it('an identity problem is still the one refusal, never a reopen answer', async () => {
    const r = await run(reopen({ token: 'short' }));
    expect(r.res.status).toBe(401);
    expect(r.body).toEqual({ error: 'pass_unavailable' });
    expect(r.calls.rpc).toEqual([]);
  });

  it('logs the action and a short code only, never the reason or the ids', async () => {
    const { deps, calls } = makeDeps({
      error: { code: 'P0001', hint: 'grant_required', message: CANARY },
    });
    await handleRequest(post(reopen({ reason: CANARY + ' reason' })), deps);
    expect(JSON.stringify(calls.log)).not.toContain(CANARY);
    expect(JSON.stringify(calls.log)).not.toContain(UNIT);
    expect(JSON.stringify(calls.log)).not.toContain(OP);
  });
});

describe('judge-door: the database refuses', () => {
  const refuse = (hint) => ({ error: { code: 'P0001', hint, message: 'internal ' + CANARY } });
  it.each([
    ['device_not_approved', 403],
    ['grant_required', 403],
    ['already_submitted', 409],
    ['unit_not_open', 409],
  ])('%s is %i with only its name', async (hint, status) => {
    const r = await run(ok(), refuse(hint));
    expect(r.res.status).toBe(status);
    expect(r.body).toEqual({ error: hint });
  });

  it('sheet_invalid carries only code and path of each problem', async () => {
    const details = JSON.stringify([
      { code: 'points_invalid', path: '1.clean', secret: CANARY },
      { code: 5, path: 'x' },
      { code: 'line_missing', path: 'grade' },
    ]);
    const r = await run(ok(), {
      error: { code: '22023', hint: 'sheet_invalid', details, message: 'm' },
    });
    expect(r.res.status).toBe(400);
    expect(r.body).toEqual({
      error: 'sheet_invalid',
      problems: [
        { code: 'points_invalid', path: '1.clean' },
        { code: 'line_missing', path: 'grade' },
      ],
    });
  });

  it('sheet_invalid without usable details has an empty list', async () => {
    const r = await run(ok(), {
      error: { code: '22023', hint: 'sheet_invalid', details: 'not json' },
    });
    expect(r.body).toEqual({ error: 'sheet_invalid', problems: [] });
  });

  it('an unexpected error or a thrown one is a plain 500 that repeats nothing', async () => {
    const odd = await run(ok(), {
      error: { code: 'XX000', message: 'boom ' + CANARY, hint: 'something_new' },
    });
    expect(odd.res.status).toBe(500);
    expect(odd.body).toEqual({ error: 'server_error' });
    const thrown = await run(ok(), { throws: true });
    expect(thrown.res.status).toBe(500);
    expect(JSON.stringify(thrown.body)).not.toContain(CANARY);
  });
});

describe('judge-door: rate limit', () => {
  it('refuses the 61st call from one address in a minute', async () => {
    const { deps, calls } = makeDeps();
    for (let i = 0; i < 60; i++) {
      const token = String(i).padStart(43, 'a'); // a different pass each time: only the address counts
      const res = await handleRequest(post(ok({ token }), { 'cf-connecting-ip': '1.2.3.4' }), deps);
      expect(res.status).toBe(200);
    }
    const res = await handleRequest(
      post(ok({ token: 'z'.repeat(43) }), { 'cf-connecting-ip': '1.2.3.4' }),
      deps,
    );
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'rate_limited' });
    expect(calls.rpc).toHaveLength(60);
    // another address is not affected
    const other = await handleRequest(
      post(ok({ token: 'y'.repeat(43) }), { 'cf-connecting-ip': '5.6.7.8' }),
      deps,
    );
    expect(other.status).toBe(200);
  });

  it('refuses the 31st call on one pass in a minute, from any address', async () => {
    const { deps } = makeDeps();
    for (let i = 0; i < 30; i++) {
      const res = await handleRequest(post(ok(), { 'cf-connecting-ip': '10.0.0.' + i }), deps);
      expect(res.status).toBe(200);
    }
    const res = await handleRequest(post(ok(), { 'cf-connecting-ip': '10.0.1.1' }), deps);
    expect(res.status).toBe(429);
  });

  it('the window slides: a minute later it is allowed again', async () => {
    const hits = new Map();
    const make = (now) => ({ ...makeDeps({ now }).deps, hits });
    for (let i = 0; i < 30; i++) await handleRequest(post(ok()), make(1_000_000));
    expect((await handleRequest(post(ok()), make(1_000_000))).status).toBe(429);
    expect((await handleRequest(post(ok()), make(1_000_000 + 61_000))).status).toBe(200);
  });

  it('a malformed pass is refused before it uses any of the limit', async () => {
    const { deps } = makeDeps();
    for (let i = 0; i < 100; i++) {
      const res = await handleRequest(post(ok({ token: 'bad' })), deps);
      expect(res.status).toBe(401);
    }
    expect((await handleRequest(post(ok()), deps)).status).toBe(200);
  });
});

describe('judge-door: logging', () => {
  it('never logs a body, a secret, an answer or a name', async () => {
    const answers = { note: CANARY };
    const secrets = [
      await run(
        ok({ action: 'submit', operation_id: OP, unit_id: UNIT, subject_key: 'bean-7', answers }),
        { error: { code: '28000', hint: 'pass_unavailable', message: CANARY } },
      ),
      await run(
        ok({ action: 'submit', operation_id: OP, unit_id: UNIT, subject_key: 'bean-7', answers }),
        { error: { code: 'XX000', message: CANARY } },
      ),
      await run(ok({ action: 'claim', device_label: CANARY }), { throws: true }),
      await run(
        ok({ action: 'submit', operation_id: OP, unit_id: UNIT, subject_key: 'bean-7', answers }),
        {
          error: { hint: 'sheet_invalid', details: JSON.stringify([{ code: 'x', path: CANARY }]) },
        },
      ),
    ];
    for (const r of secrets) {
      const logged = JSON.stringify(r.calls.log);
      for (const forbidden of [TOKEN, DEVICE, CANARY, hex(TOKEN)])
        expect(logged).not.toContain(forbidden);
    }
  });
});
