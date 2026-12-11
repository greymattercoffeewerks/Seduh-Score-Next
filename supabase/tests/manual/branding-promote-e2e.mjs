// End to end against the LOCAL stack: real encoder output (Chromium canvas), real upload, the served function, the
// public address and the database door. Not part of CI. Run after `npm run db:reset`, with the stack started from this
// folder so the edge runtime serves this code:
//   API_URL=... ANON_KEY=... node supabase/tests/manual/branding-promote-e2e.mjs
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { chromium } from '@playwright/test';

const { API_URL, ANON_KEY } = process.env;
assert.match(API_URL ?? '', /127\.0\.0\.1|localhost/, 'local stack only');
const ORG = '10c8c375-afe6-41c7-a54e-ffaa15429612';
const client = () => createClient(API_URL, ANON_KEY, { auth: { persistSession: false } });

const owner = client();
const signIn = await owner.auth.signInWithPassword({
  email: 'organiser@local.test',
  password: 'local-dev-password',
});
assert.equal(signIn.error, null);

const browser = await chromium.launch();
const page = await browser.newPage();
const draw = async (width, height, type, colour) => {
  const url = await page.evaluate(
    ([w, h, t, c]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      g.fillStyle = c;
      g.fillRect(0, 0, w / 2, h);
      return canvas.toDataURL(t, 0.9);
    },
    [width, height, type, colour],
  );
  assert.ok(url.startsWith(`data:${type};`));
  return Buffer.from(url.split(',')[1], 'base64');
};

async function promote(who, kind, bytes, type, eventId) {
  const path = `${ORG}/${randomUUID()}`;
  const up = await who.storage.from('branding-incoming').upload(path, new Blob([bytes], { type }));
  if (up.error) return { uploadError: up.error.message };
  const { data, error } = await who.functions.invoke('branding-promote', {
    body: { orgId: ORG, kind, path, eventId },
  });
  if (!error) return data;
  return { status: error.context?.status, ...(await error.context?.json?.()) };
}

let logoPath;
for (const [type, ext] of [
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
]) {
  const bytes = await draw(512, 512, type, '#c33');
  const result = await promote(owner, 'logo', bytes, type);
  assert.match(result.path ?? JSON.stringify(result), new RegExp(`^${ORG}/[0-9a-f]{64}\\.${ext}$`));
  const served = await fetch(`${API_URL}/storage/v1/object/public/branding/${result.path}`);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), type);
  assert.deepEqual(Buffer.from(await served.arrayBuffer()), bytes);
  console.log(
    `ok  ${type} published, served as checked (cache-control: ${served.headers.get('cache-control')})`,
  );
  logoPath = result.path;
  assert.equal((await promote(owner, 'logo', bytes, type)).path, logoPath);
  console.log('ok  the same image publishes again to the same address');
}

const saved = await owner.rpc('org_set_branding', {
  p_org_id: ORG,
  p_display_name: 'Local',
  p_accent_hex: null,
  p_logo_path: logoPath,
  p_logo_alt: null,
});
assert.equal(saved.error, null);
const door = await client().rpc('public_event_branding', { p_org_id: ORG });
assert.ok(door.data.logo_url.endsWith(logoPath));
console.log('ok  the saved logo comes out of the public door');

const lie = await promote(
  owner,
  'logo',
  Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
  'image/png',
);
assert.deepEqual([lie.status, lie.code], [422, 'not_an_image']);
const wide = await promote(owner, 'logo', await draw(600, 100, 'image/png', '#000'), 'image/png');
assert.deepEqual([wide.status, wide.code], [422, 'bad_dimensions']);
console.log('ok  an SVG labelled PNG and an oversize logo are refused');

const anon = await client().functions.invoke('branding-promote', {
  body: { orgId: ORG, kind: 'logo', path: `${ORG}/${randomUUID()}` },
});
assert.equal(anon.error?.context?.status, 401);
console.log('ok  the public key alone is refused');

await browser.close();
console.log('PASS');
