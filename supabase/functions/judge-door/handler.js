// judge-door: the one public door a judge's phone talks to (multi-device judging, phase J3a).
//
// A judge opens their personal link (https://<host>/judge/#/<token>). The page sends the token plus a device secret the
// phone made and keeps; this function hashes both and calls ONE of the five service-role-only database functions
// (judge_door_claim, _me, _save_draft, _submit, _head_view; the head judge's _reopen_seat is the sixth). The database does every check and builds every answer:
// this file only checks the SHAPE of the request, limits how fast it can be asked, hashes the secrets, and turns the
// database's refusals into HTTP statuses. It never reshapes a successful answer.
//
// Contract (POST, JSON, at most 16 KB; the gateway verifies the project's anon key):
//   { action: 'claim' | 'me' | 'save_draft' | 'submit' | 'head_view' | 'reopen', token, device_secret, ...per action }
//   claim:      { device_label? }                                     -> the judge's view (state waiting_for_approval | ready)
//   me:         {}                                                    -> the judge's own view
//   save_draft: { operation_id, unit_id, subject_key, client_seq, answers }  -> { saved, client_seq }
//   submit:     { operation_id, unit_id, subject_key, answers }       -> { submitted, version }
//   head_view:  { unit_id? }                                          -> { sheets: [...] } (head judge only, granted or event ended)
//   reopen:     { operation_id, unit_id, subject_key, seat, reason }  -> { ok } (head judge only, at the finish line or granted)
// Errors are { error, ... }:
//   400 bad_request | sheet_invalid (with problems [{ code, path }])      405 not POST        413 body too large
//   401 pass_unavailable  - for EVERY identity problem: a token or device secret that is malformed, unknown, expired,
//                           revoked, on a finished or locked event. The same body, never a reason.
//   403 device_not_approved | grant_required   (only after the pass itself is proved)
//   409 already_submitted | unit_not_open | unit_confirmed      429 rate_limited      500 server_error
//   404 unit_not_found | subject_not_found | seat_not_found | sheet_not_found   (reopen only, after the head judge is proved)
// Logging: the action name and a short code only. NEVER the body, the token, the device secret, answers or names (the
// tests assert this).
//
// Rate limit (best effort, in memory, per function instance): 60 calls a minute per IP and 30 a minute per pass. Instances
// are many and short-lived, so this slows a scripted guesser but is not a guarantee; the real defence is that a token is 256
// random bits. A shared (table) limit is a later hardening if the security review asks for one.
//
// Plain ES module with injected dependencies (index.ts wires the real client), so vitest drives every branch.

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const SECRET_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BODY = 16 * 1024;
const MAX_INT32 = 2147483647; // the database column is an integer
const WINDOW_MS = 60_000;
const LIMIT_PER_IP = 60;
const LIMIT_PER_PASS = 30;
const ACTIONS = ['claim', 'me', 'save_draft', 'submit', 'head_view', 'reopen'];

const DEFAULT_HITS = new Map(); // key -> timestamps within the window (per isolate); tests pass their own

function allowed(hits, key, limit, now) {
  const list = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (list.length >= limit) {
    hits.set(key, list);
    return false;
  }
  list.push(now);
  hits.set(key, list);
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (!v.some((t) => now - t < WINDOW_MS)) hits.delete(k);
  }
  return true;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
const unavailable = () => json(401, { error: 'pass_unavailable' });
const badRequest = () => json(400, { error: 'bad_request' });

async function readBody(request) {
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > MAX_BODY) return 'too_large';
    const body = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

// bytea over PostgREST is a hex string with a \x prefix
async function hashHex(prefix, secret) {
  const bytes = new TextEncoder().encode(prefix + secret);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return '\\x' + [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const subjectKey = (v) => typeof v === 'string' && v.length >= 1 && v.length <= 40;

// The shape of one action's arguments: returns the rpc name and params, or null when malformed.
function build(action, body, tokenHash, deviceHash) {
  const base = { p_token_hash: tokenHash, p_device_hash: deviceHash };
  switch (action) {
    case 'claim': {
      const label = body.device_label;
      if (label !== undefined && (typeof label !== 'string' || label.length > 40)) return null;
      return { rpc: 'judge_door_claim', args: { ...base, p_label: label ?? null } };
    }
    case 'me':
      return { rpc: 'judge_door_me', args: base };
    case 'save_draft': {
      if (!UUID_RE.test(body.operation_id ?? '') || !UUID_RE.test(body.unit_id ?? '')) return null;
      if (
        !subjectKey(body.subject_key) ||
        !Number.isSafeInteger(body.client_seq) ||
        body.client_seq < 0 ||
        body.client_seq > MAX_INT32
      )
        return null;
      if (!record(body.answers)) return null;
      return {
        rpc: 'judge_door_save_draft',
        args: {
          ...base,
          p_operation_id: body.operation_id,
          p_unit_id: body.unit_id,
          p_subject_key: body.subject_key,
          p_client_seq: body.client_seq,
          p_answers: body.answers,
        },
      };
    }
    case 'submit': {
      if (!UUID_RE.test(body.operation_id ?? '') || !UUID_RE.test(body.unit_id ?? '')) return null;
      if (!subjectKey(body.subject_key) || !record(body.answers)) return null;
      return {
        rpc: 'judge_door_submit',
        args: {
          ...base,
          p_operation_id: body.operation_id,
          p_unit_id: body.unit_id,
          p_subject_key: body.subject_key,
          p_answers: body.answers,
        },
      };
    }
    case 'reopen': {
      if (!UUID_RE.test(body.operation_id ?? '') || !UUID_RE.test(body.unit_id ?? '')) return null;
      if (
        !subjectKey(body.subject_key) ||
        !Number.isSafeInteger(body.seat) ||
        body.seat < 1 ||
        body.seat > 9
      )
        return null;
      // the reason is counted in characters (code points), as the database counts them; the check is a little stricter than the
      // database (it trims every kind of white space and bounds the untrimmed text), never looser
      if (
        typeof body.reason !== 'string' ||
        [...body.reason.trim()].length < 1 ||
        [...body.reason].length > 200
      )
        return null;
      return {
        rpc: 'judge_door_reopen_seat',
        args: {
          ...base,
          p_operation_id: body.operation_id,
          p_unit_id: body.unit_id,
          p_subject_key: body.subject_key,
          p_target_seat: body.seat,
          p_reason: body.reason,
        },
      };
    }
    case 'head_view': {
      if (body.unit_id !== undefined && body.unit_id !== null && !UUID_RE.test(body.unit_id))
        return null;
      return { rpc: 'judge_door_head_view', args: { ...base, p_unit_id: body.unit_id ?? null } };
    }
  }
  return null;
}

// problems come back from the database as JSON text in `details`; pass on only code and path, both strings
function problemsOf(details) {
  try {
    const list = JSON.parse(details);
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p && typeof p.code === 'string' && typeof p.path === 'string')
      .slice(0, 50)
      .map((p) => ({ code: p.code.slice(0, 40), path: p.path.slice(0, 80) }));
  } catch {
    return [];
  }
}

const STATUS_BY_HINT = {
  pass_unavailable: [401, 'pass_unavailable'],
  device_not_approved: [403, 'device_not_approved'],
  grant_required: [403, 'grant_required'],
  already_submitted: [409, 'already_submitted'],
  unit_not_open: [409, 'unit_not_open'],
  // the head judge's reopen: named only after the pass, the phone AND the head's right to reopen were proved
  unit_confirmed: [409, 'unit_confirmed'],
  reason_required: [400, 'reason_required'],
  unit_not_found: [404, 'unit_not_found'],
  subject_not_found: [404, 'subject_not_found'],
  seat_not_found: [404, 'seat_not_found'],
  sheet_not_found: [404, 'sheet_not_found'],
};

export async function handleRequest(request, deps) {
  const log = typeof deps.log === 'function' ? deps.log : () => {};
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();

  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return json(405, { error: 'method_not_allowed' });

  const body = await readBody(request);
  if (body === 'too_large') return json(413, { error: 'too_large' });
  if (!body) return badRequest();

  // A token or device secret that cannot be real gets the identity refusal: the same answer as a wrong one.
  if (typeof body.token !== 'string' || !SECRET_RE.test(body.token)) return unavailable();
  if (typeof body.device_secret !== 'string' || !SECRET_RE.test(body.device_secret))
    return unavailable();
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action)) return badRequest();

  const tokenHash = await hashHex('', body.token);
  const deviceHash = await hashHex('judge-device:', body.device_secret);

  // Behind Cloudflare the client address is cf-connecting-ip. Without it there is no trustworthy address
  // (x-forwarded-for is client-controlled on its left), so the per-IP limit is skipped and the per-pass limit holds.
  const ip = (request.headers.get('cf-connecting-ip') ?? '').trim().slice(0, 64);
  const hits = deps.hits ?? DEFAULT_HITS;
  if (
    (ip !== '' && !allowed(hits, 'ip:' + ip, LIMIT_PER_IP, now)) ||
    !allowed(hits, 'pass:' + tokenHash, LIMIT_PER_PASS, now)
  ) {
    log('info', 'judge_door_rate_limited', { action });
    return json(429, { error: 'rate_limited' });
  }

  const call = build(action, body, tokenHash, deviceHash);
  if (!call) return badRequest();

  let result;
  try {
    result = await deps.admin.rpc(call.rpc, call.args);
  } catch {
    log('error', 'judge_door_rpc_failed', { action, code: 'threw' });
    return json(500, { error: 'server_error' });
  }
  const { data, error } = result ?? {};
  if (error) {
    const hint = typeof error.hint === 'string' ? error.hint : '';
    if (hint === 'sheet_invalid') {
      log('info', 'judge_door_refused', { action, hint });
      return json(400, { error: 'sheet_invalid', problems: problemsOf(error.details) });
    }
    const mapped = STATUS_BY_HINT[hint];
    if (mapped) {
      log('info', 'judge_door_refused', { action, hint });
      return json(mapped[0], { error: mapped[1] });
    }
    const code =
      typeof error.code === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(error.code)
        ? error.code
        : 'unknown';
    log('error', 'judge_door_rpc_failed', { action, code });
    return json(500, { error: 'server_error' });
  }
  return json(200, data);
}
