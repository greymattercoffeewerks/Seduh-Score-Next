// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./brandingImage.js', async (importOriginal) => ({
  ...(await importOriginal()),
  reencodeLogo: vi.fn(),
}));
vi.mock('./entitlements.js', () => ({ canAccess: vi.fn(() => true) }));
vi.mock('./team.js', () => ({ canManageTeam: vi.fn(async () => true) }));
vi.mock('./brandingApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadBranding: vi.fn(),
  saveBranding: vi.fn(async () => {}),
  clearBranding: vi.fn(async () => {}),
  uploadLogo: vi.fn(),
}));

import { canAccess } from './entitlements.js';
import { canManageTeam } from './team.js';
import {
  loadBranding,
  saveBranding,
  clearBranding,
  uploadLogo,
  BrandingError,
} from './brandingApi.js';
import { reencodeLogo } from './brandingImage.js';
import {
  mountBrandingScreen,
  validateKit,
  describeAccent,
  ACCENT_PRESETS,
} from './brandingScreen.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const KIT = {
  displayName: 'Acme',
  accentHex: '#e91e63',
  logoPath: null,
  logoAlt: '',
  logoUrl: null,
};

async function mount() {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  await mountBrandingScreen(root, { orgId: ORG, orgName: 'Acme Coffee', client: {} });
  return root;
}
const type = (input, value) => {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  canAccess.mockReturnValue(true);
  canManageTeam.mockResolvedValue(true);
  loadBranding.mockResolvedValue(KIT);
});

describe('validateKit and describeAccent', () => {
  it('names the problem, or returns null', () => {
    expect(validateKit({ displayName: 'A', accentHex: '', logoAlt: '' })).toBeNull();
    expect(validateKit({ displayName: 'x'.repeat(61), accentHex: '', logoAlt: '' })).toMatch(
      /at most 60/,
    );
    expect(validateKit({ displayName: 'A', accentHex: 'red', logoAlt: '' })).toMatch(/#0f766e/);
    expect(validateKit({ displayName: 'A', accentHex: '', logoAlt: 'y'.repeat(121) })).toMatch(
      /at most 120/,
    );
  });
  it('says when the colour will be adjusted, and nothing for a bad value', () => {
    expect(describeAccent('nope')).toBeNull();
    expect(describeAccent('#ffff00')).toMatch(/Adjusted to stay readable/);
    expect(describeAccent('#0b3d91')).toBeTruthy();
  });
});

describe('the screen', () => {
  it('shows the saved kit and a preview that carries the always-on credit', async () => {
    const root = await mount();
    expect(root.querySelector('#branding-name').value).toBe('Acme');
    expect(root.querySelector('#branding-hex').value).toBe('#e91e63');
    const previews = root.querySelectorAll('.branding-preview');
    expect(previews).toHaveLength(2);
    for (const preview of previews) expect(preview.textContent).toContain('Powered by Seduh Score');
    expect(root.querySelector('.branding-preview-name').textContent).toBe('Acme');
  });
  it('updates the preview as the name and colour change', async () => {
    const root = await mount();
    type(root.querySelector('#branding-name'), 'Other Name');
    expect(root.querySelector('.branding-preview-name').textContent).toBe('Other Name');
    type(root.querySelector('#branding-hex'), '#2dd4c0');
    expect(
      root.querySelector('.branding-preview').style.getPropertyValue('--color-accent'),
    ).toBeTruthy();
  });
  it('offers the usual brand colours as buttons, which set the colour without the browser picker', async () => {
    const root = await mount();
    const swatches = [...root.querySelectorAll('.branding-swatch')];
    expect(swatches.length).toBe(ACCENT_PRESETS.length);
    for (const swatch of swatches) {
      expect(swatch.type).toBe('button');
      expect(swatch.getAttribute('aria-label')).toMatch(/, #[0-9a-f]{6}$/);
    }
    // the saved colour (#e91e63) is not a preset: none is pressed
    expect(swatches.some((b) => b.getAttribute('aria-pressed') === 'true')).toBe(false);
    const blue = swatches.find((b) => b.dataset.hex === '#1d4ed8');
    blue.click();
    expect(root.querySelector('#branding-hex').value).toBe('#1d4ed8');
    expect(root.querySelector('#branding-color-picker').value).toBe('#1d4ed8');
    expect(blue.getAttribute('aria-pressed')).toBe('true');
    expect(
      root.querySelector('.branding-preview').style.getPropertyValue('--color-accent'),
    ).toBeTruthy();
    // typing another code moves the pressed state off it
    type(root.querySelector('#branding-hex'), '#dc2626');
    expect(blue.getAttribute('aria-pressed')).toBe('false');
    expect(swatches.find((b) => b.dataset.hex === '#dc2626').getAttribute('aria-pressed')).toBe(
      'true',
    );
  });
  it('saves the whole kit, and says so', async () => {
    const root = await mount();
    type(root.querySelector('#branding-name'), 'New Name');
    root
      .querySelector('form')
      .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush();
    expect(saveBranding).toHaveBeenCalledWith(
      ORG,
      { displayName: 'New Name', accentHex: '#e91e63', logoAlt: '', logoPath: null },
      {},
    );
    expect(root.querySelector('#branding-feedback').textContent).toBe('Branding saved.');
  });
  it('refuses a bad colour without calling the server', async () => {
    const root = await mount();
    type(root.querySelector('#branding-hex'), 'red');
    root
      .querySelector('form')
      .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush();
    expect(saveBranding).not.toHaveBeenCalled();
    expect(root.querySelector('#branding-feedback').dataset.tone).toBe('error');
  });
  it('shows the database refusal in words and keeps what was typed', async () => {
    saveBranding.mockRejectedValueOnce(
      new BrandingError('This plan does not include audience branding.'),
    );
    const root = await mount();
    type(root.querySelector('#branding-name'), 'Typed');
    root
      .querySelector('form')
      .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
    await flush();
    expect(root.querySelector('#branding-feedback').textContent).toMatch(/does not include/);
    expect(root.querySelector('#branding-name').value).toBe('Typed');
  });
  it('is read-only for someone who is not an owner', async () => {
    canManageTeam.mockResolvedValue(false);
    const root = await mount();
    expect(root.textContent).toMatch(/Only an owner/);
    expect(root.querySelector('#branding-save').disabled).toBe(true);
    expect(root.querySelector('#branding-clear')).toBeNull();
  });
  it('explains a plan without branding and switches saving off', async () => {
    canAccess.mockReturnValue(false);
    const root = await mount();
    expect(root.textContent).toMatch(/does not include audience branding/);
    expect(root.querySelector('a[href="/contact/"]')).toBeTruthy();
    expect(root.querySelector('#branding-save').disabled).toBe(true);
  });
  it('removes all branding only after a confirm', async () => {
    const root = await mount();
    root.querySelector('#branding-clear').click();
    expect(clearBranding).not.toHaveBeenCalled();
    root.querySelector('#branding-clear-confirm').click();
    await flush();
    expect(clearBranding).toHaveBeenCalledWith(ORG, {});
  });
  it('offers a retry when the kit cannot load', async () => {
    loadBranding.mockRejectedValueOnce(new Error('offline'));
    const root = await mount();
    expect(root.textContent).toMatch(/could not load/);
    loadBranding.mockResolvedValueOnce(KIT);
    [...root.querySelectorAll('button')].find((b) => b.textContent === 'Retry').click();
    await flush();
    expect(root.querySelector('#branding-name').value).toBe('Acme');
  });

  const submit = (root) =>
    root
      .querySelector('form')
      .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
  const pick = async (root, name = 'logo.png') => {
    const input = root.querySelector('#branding-logo-file');
    Object.defineProperty(input, 'files', {
      value: [{ name, type: 'image/png', size: 5 }],
      configurable: true,
    });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
  };

  it('publishes a picked logo first, then saves the path it was given', async () => {
    reencodeLogo.mockResolvedValue({ type: 'image/webp', size: 9 });
    uploadLogo.mockResolvedValue(`${ORG}/${'b'.repeat(64)}.webp`);
    const root = await mount();
    await pick(root);
    expect(root.querySelector('#branding-feedback').textContent).toMatch(/Image ready/);
    submit(root);
    await flush();
    expect(uploadLogo).toHaveBeenCalledWith(ORG, { type: 'image/webp', size: 9 }, {});
    expect(saveBranding.mock.calls[0][1].logoPath).toBe(`${ORG}/${'b'.repeat(64)}.webp`);
    expect(loadBranding).toHaveBeenCalledTimes(2); // the screen shows what the server now holds
  });
  it('saves nothing when the logo is refused, and keeps the pick', async () => {
    reencodeLogo.mockResolvedValue({ type: 'image/webp', size: 9 });
    uploadLogo.mockRejectedValue(
      new BrandingError('That file is not a still PNG, JPEG or WebP image.'),
    );
    const root = await mount();
    await pick(root);
    submit(root);
    await flush();
    expect(saveBranding).not.toHaveBeenCalled();
    expect(root.querySelector('#branding-feedback').textContent).toMatch(/not a still/);
    expect(root.querySelector('.branding-preview-logo')).toBeTruthy();
  });
  it('Remove logo drops it, and the save sends no logo and no description', async () => {
    loadBranding.mockResolvedValue({
      ...KIT,
      logoPath: `${ORG}/${'c'.repeat(64)}.png`,
      logoUrl: 'https://x.test/l.png',
      logoAlt: 'Our mark',
    });
    const root = await mount();
    root.querySelector('#branding-logo-remove').click();
    submit(root);
    await flush();
    expect(saveBranding.mock.calls[0][1]).toMatchObject({ logoPath: null, logoAlt: '' });
  });
  it('switches every control off while saving, so nothing typed then can be lost', async () => {
    let finish;
    saveBranding.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    const root = await mount();
    submit(root);
    await flush();
    for (const id of ['#branding-name', '#branding-hex', '#branding-save', '#branding-alt']) {
      expect(root.querySelector(id).disabled).toBe(true);
    }
    finish();
    await flush();
    expect(root.querySelector('#branding-name').disabled).toBe(false);
  });
  it('refuses to save while a picked logo is still being made, and drops a pick that finishes after a reload', async () => {
    let finishPick;
    reencodeLogo.mockReturnValueOnce(new Promise((resolve) => (finishPick = resolve)));
    const root = await mount();
    await pick(root);
    submit(root);
    await flush();
    expect(saveBranding).not.toHaveBeenCalled();
    expect(root.querySelector('#branding-feedback').textContent).toMatch(/Wait for the image/);
    // removing the logo (or a reload, as after a save) cancels the pick: the late result must not become a hidden pending logo
    root.querySelector('#branding-logo-remove').click();
    finishPick({ type: 'image/webp', size: 9 });
    await flush();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });
  it('after a save whose reload fails, says the change was saved', async () => {
    const root = await mount();
    loadBranding.mockRejectedValueOnce(new Error('offline'));
    submit(root);
    await flush();
    expect(root.textContent).toMatch(/was saved, but the screen could not refresh/);
  });
  it('writes nothing to the outlet once the screen has been left', async () => {
    let fail;
    loadBranding.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
    const root = document.createElement('div');
    const controller = new AbortController();
    const mounting = mountBrandingScreen(root, {
      orgId: ORG,
      client: {},
      signal: controller.signal,
    });
    controller.abort();
    root.textContent = 'EVENTS';
    fail(new Error('slow'));
    await mounting;
    expect(root.textContent).toBe('EVENTS');
  });

  it('names every input for a screen reader, and keeps focus on the confirmation after a save', async () => {
    const root = await mount();
    for (const id of ['#branding-name', '#branding-hex', '#branding-logo-file', '#branding-alt']) {
      expect(root.querySelector(id).getAttribute('aria-label')).toBeTruthy();
    }
    submit(root);
    await flush();
    expect(document.activeElement.id).toBe('branding-feedback');
    expect(document.activeElement.textContent).toBe('Branding saved.');
  });
});
