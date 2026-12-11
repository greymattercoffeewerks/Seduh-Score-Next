// The Branding screen's server calls (BR-F1): read the organisation's brand kit, save or clear it, and turn a picked
// logo into a published one (private holding area, then the `branding-promote` function, which checks the bytes).
// The database decides who may do what (owner, plan); this module only carries the call and puts the refusal in words.
import { getSupabase } from './supabaseClient.js';
import { invokeEdgeFunction } from './edgeFunction.js';

export const PROMOTE_FUNCTION = 'branding-promote';
const INCOMING = 'branding-incoming';
const PUBLIC = 'branding';

export class BrandingError extends Error {}

const GENERIC = 'Something went wrong. Try again.';
const OFFLINE = 'No connection. Check your internet and try again.';

// One line for every way the database refuses (stable hints) and every answer of the publish function (stable codes).
const BY_HINT = {
  branding_not_allowed: 'This plan does not include audience branding.',
  branding_invalid: 'One of the values is not valid. Check the name, colour and description.',
};
const BY_CODE = {
  not_allowed: 'You cannot change this branding.',
  too_large: 'That image file is too large.',
  not_an_image: 'That file is not a still PNG, JPEG or WebP image.',
  bad_dimensions: 'That image is too big. Use one up to 512 by 512.',
  too_many: 'Too many images are stored. Try again tomorrow.',
  not_found: 'The upload did not arrive. Try again.',
  sign_in: 'Sign in again, then try again.',
};

export function describeBrandingError(error) {
  if (error instanceof BrandingError) return error.message;
  return GENERIC;
}

// The organisation's kit, or null when none is set.
export async function loadBranding(orgId, client = getSupabase()) {
  const { data, error } = await client
    .from('org_branding')
    .select('display_name, accent_hex, logo_path, logo_alt')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) throw new BrandingError(GENERIC);
  if (!data) return null;
  const logoUrl = data.logo_path
    ? (client.storage.from(PUBLIC).getPublicUrl(data.logo_path).data?.publicUrl ?? null)
    : null;
  return {
    displayName: data.display_name ?? '',
    accentHex: data.accent_hex ?? '',
    logoPath: data.logo_path ?? null,
    logoAlt: data.logo_alt ?? '',
    logoUrl,
  };
}

// Replaces the whole kit (a blank field is cleared; all blank removes it).
export async function saveBranding(orgId, kit, client = getSupabase()) {
  const { error } = await client.rpc('org_set_branding', {
    p_org_id: orgId,
    p_display_name: kit.displayName || null,
    p_accent_hex: kit.accentHex || null,
    p_logo_path: kit.logoPath || null,
    p_logo_alt: kit.logoAlt || null,
  });
  if (error) {
    if (BY_HINT[error.hint]) throw new BrandingError(BY_HINT[error.hint]);
    if (error.code === '42501') {
      throw new BrandingError('Only an owner of this organisation can change its branding.');
    }
    throw new BrandingError(GENERIC);
  }
}

export async function clearBranding(orgId, client = getSupabase()) {
  const { error } = await client.rpc('org_clear_branding', { p_org_id: orgId });
  if (error) {
    if (error.code === '42501') {
      throw new BrandingError('Only an owner of this organisation can change its branding.');
    }
    throw new BrandingError(GENERIC);
  }
}

// Uploads the (already small) image to the holding area and asks the function to check and publish it.
// Resolves the published path, which is what saveBranding takes as `logoPath`.
export async function uploadLogo(orgId, blob, client = getSupabase()) {
  const path = `${orgId}/${crypto.randomUUID()}`;
  const { error: uploadError } = await client.storage
    .from(INCOMING)
    .upload(path, blob, { contentType: blob.type, upsert: false });
  if (uploadError) {
    throw new BrandingError(
      'The image could not be uploaded. If you uploaded several images just now, wait a few minutes and try again.',
    );
  }
  const { data, error } = await invokeEdgeFunction(client, PROMOTE_FUNCTION, {
    orgId,
    kind: 'logo',
    path,
  });
  if (error) {
    if (error.offline) throw new BrandingError(OFFLINE);
    throw new BrandingError(BY_CODE[error.payload?.code] ?? GENERIC);
  }
  if (typeof data?.path !== 'string') throw new BrandingError(GENERIC);
  return data.path;
}
