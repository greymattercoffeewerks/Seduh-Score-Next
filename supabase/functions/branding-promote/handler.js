// branding-promote: the only way an image gets into the public `branding` bucket (BRANDING-SPEC 4.2, BR-C1).
//
// A member first uploads to the private `branding-incoming` bucket. This function asks the database whether the caller
// may publish it, downloads it ONCE, checks those bytes (type, size, dimensions, one still image, nothing appended) and
// writes the same bytes to `branding/{org}/{sha256}.{ext}`. The caller then saves that path with org_set_branding or
// event_set_banner. Nothing is re-encoded here (D-BR7): the bytes published are the bytes checked.
//
// Contract (POST, JSON, caller's session JWT in Authorization):
//   { orgId, kind: 'logo', path }                              -> 200 { path }
//   { orgId, kind: 'banner_landscape'|'banner_portrait'|'sponsor_logo', eventId, path } -> 200 { path }
// `path` in is the incoming object name `{orgId}/{uuid}`. Errors are { error, code } with 400/401/403/404/405/409/422/500.
// A file that fails the check is deleted from incoming, so it does not hold one of the organisation's waiting places.
//
// Every allowed call first sweeps: whatever public.branding_orphans lists is removed through the Storage API (best
// effort; there is no scheduler). A call with a path that is not there still sweeps (then answers 404), which is how a
// screen can free an organisation whose waiting area is full of abandoned uploads.

import { inspectImage } from './image.js';

export const INCOMING = 'branding-incoming';
export const PUBLIC = 'branding';
export const FOLDER_LIMIT = 100;

export const LIMITS = {
  logo: { bytes: 500 * 1024, width: 512, height: 512 },
  // a sponsor's logo: the same file rules as the organisation's logo; the database decides who may (BR-F2, Branding+)
  sponsor_logo: { bytes: 500 * 1024, width: 512, height: 512 },
  banner_landscape: { bytes: 600 * 1024, width: 1920, height: 1080, ratio: 16 / 9 },
  banner_portrait: { bytes: 600 * 1024, width: 1080, height: 1920, ratio: 9 / 16 },
};

const CORS_HEADERS = {
  // No cookies: the bearer token is the only credential, and the database check below decides.
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_RE = new RegExp(`^${UUID}$`);
const NAME_RE = new RegExp(`^${UUID}/${UUID}$`);

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}
const refuse = (status, code, error) => json(status, { code, error });
const failed = () => refuse(500, 'failed', 'Something went wrong. Try again.');

// The problem with these bytes for this kind of image, or null.
function problem(image, bytes, declaredType, limit) {
  if (bytes.length > limit.bytes) return ['too_large', 'That image file is too large.'];
  if (!image || (declaredType && declaredType !== image.type)) {
    return ['not_an_image', 'That file is not a still PNG, JPEG or WebP image.'];
  }
  const { width, height } = image;
  if (width > limit.width || height > limit.height) {
    return ['bad_dimensions', `The image must be at most ${limit.width} by ${limit.height}.`];
  }
  if (limit.ratio && Math.abs(width / height / limit.ratio - 1) > 0.01) {
    return ['bad_dimensions', 'The banner has the wrong shape.'];
  }
  return null;
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sweep(admin) {
  try {
    const { data, error } = await admin.rpc('branding_orphans', { p_limit: 50 });
    if (error) return;
    for (const bucket of [INCOMING, PUBLIC]) {
      const names = (data ?? []).filter((row) => row.bucket_id === bucket).map((row) => row.name);
      if (names.length) await admin.storage.from(bucket).remove(names);
    }
  } catch {
    // Not what the caller asked for; the next call sweeps again.
  }
}

async function handle(request, deps) {
  const header = request.headers.get('Authorization') ?? '';
  const token = /^Bearer\s+(\S+)$/i.exec(header)?.[1];
  if (!token) return refuse(401, 'sign_in', 'Sign in first.');

  let body = null;
  try {
    body = await request.json();
  } catch {
    // handled below
  }
  const { orgId, kind, path, eventId } = body ?? {};
  const limit = Object.hasOwn(LIMITS, kind) ? LIMITS[kind] : null;
  const banner = kind !== 'logo'; // every kind but the organisation's logo belongs to one event
  if (
    !limit ||
    typeof orgId !== 'string' ||
    !UUID_RE.test(orgId) ||
    typeof path !== 'string' ||
    !NAME_RE.test(path) ||
    !path.startsWith(`${orgId}/`) ||
    (banner && (typeof eventId !== 'string' || !UUID_RE.test(eventId)))
  ) {
    return refuse(400, 'bad_request', 'The request was not understood.');
  }

  const userClient = deps.createUserClient(header);
  const { data: caller, error: callerError } = await userClient.auth.getUser(token);
  if (callerError || !caller?.user) return refuse(401, 'sign_in', 'Sign in again.');

  // May they: the database decides (member, role for a logo, the event, the plan), before any file is read.
  const { data: allowed, error: allowedError } = await userClient.rpc('branding_can_promote', {
    p_org_id: orgId,
    p_kind: kind,
    p_event_id: banner ? eventId : null,
  });
  if (allowedError) return failed();
  if (allowed !== true) return refuse(403, 'not_allowed', 'You cannot change this branding.');

  const admin = deps.createAdminClient();
  // Before anything else is read or counted, so a full folder or a full waiting area can always recover.
  await sweep(admin);
  const incoming = admin.storage.from(INCOMING);
  const { data: file, error: downloadError } = await incoming.download(path);
  if (downloadError || !file) {
    return refuse(404, 'not_found', 'That upload is not there any more. Upload it again.');
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = inspectImage(bytes);
  const wrong = problem(image, bytes, file.type, limit);
  if (wrong) {
    await incoming.remove([path]);
    return refuse(422, ...wrong);
  }

  const published = admin.storage.from(PUBLIC);
  const name = `${orgId}/${await sha256Hex(bytes)}.${image.ext}`;
  // So a member cannot fill the project's Storage by publishing image after image (unused ones go after a day).
  const { data: existing, error: listError } = await published.list(orgId, {
    limit: FOLDER_LIMIT + 1,
  });
  if (listError) return failed();
  if (existing.length >= FOLDER_LIMIT && !existing.some((o) => `${orgId}/${o.name}` === name)) {
    await incoming.remove([path]);
    return refuse(409, 'too_many', 'Too many images are stored. Try again tomorrow.');
  }

  // upsert: publishing the same image again refreshes its date, which restarts the sweep's 24 hour grace.
  const { error: uploadError } = await published.upload(name, bytes, {
    contentType: image.type,
    cacheControl: '31536000',
    upsert: true,
  });
  if (uploadError) return failed();

  await incoming.remove([path]);
  return json(200, { path: name });
}

export async function handleRequest(request, deps) {
  if (request.method === 'OPTIONS')
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== 'POST') return refuse(405, 'method', 'Use POST.');
  try {
    return await handle(request, deps);
  } catch {
    return failed();
  }
}
