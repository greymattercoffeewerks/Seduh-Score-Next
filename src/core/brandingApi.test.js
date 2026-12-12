import { describe, it, expect } from 'vitest';
import {
  loadBranding,
  saveBranding,
  clearBranding,
  uploadLogo,
  describeBrandingError,
  BrandingError,
  PROMOTE_FUNCTION,
} from './brandingApi.js';

const ORG = '11111111-1111-4111-8111-111111111111';

function client({ row = null, rpcError = null, uploadError = null, fn = {} } = {}) {
  const calls = { rpc: [], upload: [], invoke: [] };
  const c = {
    calls,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }),
    storage: {
      from: (bucket) => ({
        getPublicUrl: (path) => ({ data: { publicUrl: `https://x.test/${bucket}/${path}` } }),
        upload: async (path, blob, options) => {
          calls.upload.push([bucket, path, options]);
          return { error: uploadError };
        },
      }),
    },
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      return { error: rpcError };
    },
    functions: {
      invoke: async (name, options) => {
        calls.invoke.push([name, options.body]);
        if (fn.error) return { data: null, error: fn.error };
        return { data: fn.data ?? { path: `${ORG}/${'a'.repeat(64)}.png` }, error: null };
      },
    },
  };
  return c;
}

describe('loadBranding', () => {
  it('is null with no kit, and carries the public logo address when there is one', async () => {
    expect(await loadBranding(ORG, client())).toBeNull();
    const kit = await loadBranding(
      ORG,
      client({
        row: {
          display_name: 'Acme',
          accent_hex: '#112233',
          logo_path: `${ORG}/x.png`,
          logo_alt: '',
        },
      }),
    );
    expect(kit).toMatchObject({ displayName: 'Acme', accentHex: '#112233' });
    expect(kit.logoUrl).toBe(`https://x.test/branding/${ORG}/x.png`);
  });
});

describe('saveBranding and clearBranding', () => {
  it('sends the whole kit, blanks as null', async () => {
    const c = client();
    await saveBranding(ORG, { displayName: 'Acme', accentHex: '', logoPath: null, logoAlt: '' }, c);
    expect(c.calls.rpc).toEqual([
      [
        'org_set_branding',
        {
          p_org_id: ORG,
          p_display_name: 'Acme',
          p_accent_hex: null,
          p_logo_path: null,
          p_logo_alt: null,
        },
      ],
    ]);
    await clearBranding(ORG, c);
    expect(c.calls.rpc[1][0]).toBe('org_clear_branding');
  });
  it('turns each refusal into words', async () => {
    const kit = { displayName: 'A', accentHex: '', logoPath: null, logoAlt: '' };
    await expect(
      saveBranding(ORG, kit, client({ rpcError: { hint: 'branding_not_allowed' } })),
    ).rejects.toThrow(/does not include audience branding/);
    await expect(
      saveBranding(ORG, kit, client({ rpcError: { hint: 'branding_invalid' } })),
    ).rejects.toThrow(/not valid/);
    await expect(saveBranding(ORG, kit, client({ rpcError: { code: '42501' } }))).rejects.toThrow(
      /Only an owner/,
    );
    await expect(clearBranding(ORG, client({ rpcError: { code: '42501' } }))).rejects.toThrow(
      /Only an owner/,
    );
    await expect(saveBranding(ORG, kit, client({ rpcError: { code: 'XX000' } }))).rejects.toThrow(
      /Something went wrong/,
    );
  });
});

describe('uploadLogo', () => {
  const png = { type: 'image/png', size: 5 };
  it('uploads to the holding area under the organisation, then asks the function', async () => {
    const c = client();
    const path = await uploadLogo(ORG, png, c);
    const [bucket, uploaded] = c.calls.upload[0];
    expect(bucket).toBe('branding-incoming');
    expect(uploaded).toMatch(new RegExp(`^${ORG}/[0-9a-f-]{36}$`));
    expect(c.calls.invoke).toEqual([
      [PROMOTE_FUNCTION, { orgId: ORG, kind: 'logo', path: uploaded }],
    ]);
    expect(path).toBe(`${ORG}/${'a'.repeat(64)}.png`);
  });
  it('says why the function refused, in words, and when there is no connection', async () => {
    const refuse = (code) =>
      client({ fn: { error: { context: { status: 422, json: async () => ({ code }) } } } });
    await expect(uploadLogo(ORG, png, refuse('not_an_image'))).rejects.toThrow(/still PNG/);
    await expect(uploadLogo(ORG, png, refuse('bad_dimensions'))).rejects.toThrow(
      /wrong size or shape/,
    );
    await expect(uploadLogo(ORG, png, refuse('too_many'))).rejects.toThrow(/Too many/);
    await expect(uploadLogo(ORG, png, refuse('mystery'))).rejects.toThrow(/Something went wrong/);
    await expect(
      uploadLogo(ORG, png, client({ fn: { error: new TypeError('Failed to fetch') } })),
    ).rejects.toThrow(/No connection/);
  });
  it('stops, and never calls the function, when the upload itself fails', async () => {
    const c = client({ uploadError: { message: 'policy' } });
    await expect(uploadLogo(ORG, png, c)).rejects.toBeInstanceOf(BrandingError);
    expect(c.calls.invoke).toEqual([]);
  });
});

describe('describeBrandingError', () => {
  it('shows our own words and hides anything else', () => {
    expect(describeBrandingError(new BrandingError('Nope.'))).toBe('Nope.');
    expect(describeBrandingError(new Error('secret detail'))).toBe(
      'Something went wrong. Try again.',
    );
  });
});

describe('event banners', () => {
  const EVENT = '22222222-2222-4222-8222-222222222222';
  const bannerClient = (row, rpcError = null) => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    }),
    storage: {
      from: (b) => ({ getPublicUrl: (p) => ({ data: { publicUrl: `https://x.test/${b}/${p}` } }) }),
    },
    rpc: async (name, args) => {
      bannerClient.last = [name, args];
      return { error: rpcError };
    },
  });

  it('loads none as null and a row with public addresses', async () => {
    const { loadEventBanners } = await import('./brandingApi.js');
    expect(await loadEventBanners(EVENT, bannerClient(null))).toBeNull();
    const row = { banner_landscape_path: 'o/a.webp', banner_portrait_path: null, banner_alt: 'Hi' };
    expect(await loadEventBanners(EVENT, bannerClient(row))).toEqual({
      landscapePath: 'o/a.webp',
      portraitPath: null,
      alt: 'Hi',
      landscapeUrl: 'https://x.test/branding/o/a.webp',
      portraitUrl: null,
    });
  });

  it('saves with blanks as null, and words a closed event, a plan without branding and a non-member', async () => {
    const { saveEventBanners, clearEventBanners } = await import('./brandingApi.js');
    await saveEventBanners(
      EVENT,
      { landscapePath: 'o/a.webp', portraitPath: '', alt: '' },
      bannerClient(null),
    );
    expect(bannerClient.last).toEqual([
      'event_set_banner',
      { p_event_id: EVENT, p_landscape_path: 'o/a.webp', p_portrait_path: null, p_alt: null },
    ]);
    await expect(
      saveEventBanners(EVENT, {}, bannerClient(null, { hint: 'event_closed' })),
    ).rejects.toThrow(/closed/);
    await expect(
      saveEventBanners(EVENT, {}, bannerClient(null, { hint: 'branding_not_allowed' })),
    ).rejects.toBeInstanceOf(BrandingError);
    await expect(clearEventBanners(EVENT, bannerClient(null, { code: '42501' }))).rejects.toThrow(
      /cannot change/,
    );
  });

  it('uploadImage asks the function for a banner with its event id', async () => {
    const { uploadImage } = await import('./brandingApi.js');
    const c = client({ fn: { data: { path: 'o/h.webp' } } });
    await uploadImage(
      ORG,
      new Blob(['x'], { type: 'image/webp' }),
      { kind: 'banner_landscape', eventId: '22222222-2222-4222-8222-222222222222' },
      c,
    );
    expect(c.calls.invoke[0][1]).toMatchObject({
      kind: 'banner_landscape',
      eventId: '22222222-2222-4222-8222-222222222222',
      orgId: ORG,
    });
  });
});
