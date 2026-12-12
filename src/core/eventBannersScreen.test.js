// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./brandingImage.js', async (importOriginal) => ({
  ...(await importOriginal()),
  reencodeBanner: vi.fn(),
}));
vi.mock('./entitlements.js', () => ({ canAccess: vi.fn(() => true) }));
vi.mock('./events.js', () => ({
  findEvent: vi.fn(async () => ({ id: 'e1', org_id: 'o1', name: 'Night Brew', format: 'btc' })),
}));
vi.mock('./brandingApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadEventBanners: vi.fn(),
  saveEventBanners: vi.fn(async () => {}),
  clearEventBanners: vi.fn(async () => {}),
  uploadImage: vi.fn(),
}));

import { canAccess } from './entitlements.js';
import {
  loadEventBanners,
  saveEventBanners,
  clearEventBanners,
  uploadImage,
  BrandingError,
} from './brandingApi.js';
import { reencodeBanner, BrandingImageError } from './brandingImage.js';
import { mountEventBannersScreen, validateBannerAlt } from './eventBannersScreen.js';

const SAVED = {
  landscapePath: 'o1/l.webp',
  portraitPath: null,
  alt: 'Night',
  landscapeUrl: 'https://x.test/branding/o1/l.webp',
  portraitUrl: null,
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
async function mount(options = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const handle = await mountEventBannersScreen(root, { eventId: 'e1', client: {}, ...options });
  return { root, handle };
}
function pick(root, shape, name = 'p.png') {
  const input = root.querySelector(`#banner-${shape}-file`);
  Object.defineProperty(input, 'files', {
    value: [new File(['x'], name, { type: 'image/png' })],
    configurable: true,
  });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const submit = (root) =>
  root
    .querySelector('form')
    .dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));

beforeEach(() => {
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  canAccess.mockReturnValue(true);
  loadEventBanners.mockResolvedValue(SAVED);
});

describe('validateBannerAlt', () => {
  it('allows up to 120 characters', () => {
    expect(validateBannerAlt('a'.repeat(120))).toBeNull();
    expect(validateBannerAlt('a'.repeat(121))).toMatch(/at most 120/);
  });
});

describe('the event banners screen', () => {
  it('shows the saved banner and the event name, with a heading to focus', async () => {
    const { root } = await mount();
    expect(root.textContent).toContain('Night Brew');
    expect(root.querySelector('.banner-preview-landscape img').getAttribute('src')).toBe(
      SAVED.landscapeUrl,
    );
    expect(root.querySelector('.banner-preview-portrait').hidden).toBe(true);
    expect(root.querySelector('#banner-portrait-remove').hidden).toBe(true);
    expect(document.activeElement.id).toBe('banners-heading');
    for (const id of ['#banner-landscape-file', '#banner-portrait-file', '#banner-alt']) {
      expect(root.querySelector(id).getAttribute('aria-label')).toBeTruthy();
    }
  });

  it('crops a picked picture to its shape, uploads it with the event, then saves the paths', async () => {
    reencodeBanner.mockResolvedValue(new Blob(['b'], { type: 'image/webp' }));
    uploadImage.mockResolvedValue('o1/new.webp');
    const { root } = await mount();
    pick(root, 'portrait');
    await flush();
    expect(reencodeBanner).toHaveBeenCalledWith(expect.any(File), 'portrait', 'center');
    expect(root.querySelector('.banner-preview-portrait img').getAttribute('src')).toBe(
      'blob:preview',
    );
    submit(root);
    await flush();
    await flush();
    expect(uploadImage).toHaveBeenCalledWith(
      'o1',
      expect.any(Blob),
      { kind: 'banner_portrait', eventId: 'e1' },
      {},
    );
    expect(saveEventBanners).toHaveBeenCalledWith(
      'e1',
      { landscapePath: 'o1/l.webp', portraitPath: 'o1/new.webp', alt: 'Night' },
      {},
    );
    expect(document.activeElement.id).toBe('banners-feedback');
    expect(document.activeElement.textContent).toBe('Banners saved.');
  });

  it('crops again when another part is chosen, keeping the same picture', async () => {
    reencodeBanner.mockResolvedValue(new Blob(['b'], { type: 'image/webp' }));
    const { root } = await mount();
    pick(root, 'landscape');
    await flush();
    const focus = root.querySelector('#banner-landscape-focus');
    expect(focus.hidden).toBe(false);
    focus.value = 'end';
    focus.dispatchEvent(new Event('change', { bubbles: true }));
    await flush();
    // the keyboard user stays on the control they changed
    expect(document.activeElement.id).toBe('banner-landscape-focus');
    expect(reencodeBanner).toHaveBeenLastCalledWith(expect.any(File), 'landscape', 'end');
  });

  it('shows why a picture was refused and saves nothing', async () => {
    reencodeBanner.mockRejectedValue(
      new BrandingImageError('That picture is too small for a banner. Use a larger one.'),
    );
    const { root } = await mount();
    pick(root, 'landscape');
    await flush();
    expect(root.querySelector('#banners-feedback').textContent).toMatch(/too small/);
    expect(saveEventBanners).not.toHaveBeenCalled();
  });

  it('reports a refused upload or save in words, and disables every control while it is out', async () => {
    reencodeBanner.mockResolvedValue(new Blob(['b'], { type: 'image/webp' }));
    let release;
    uploadImage.mockReturnValue(new Promise((resolve) => (release = resolve)));
    const { root } = await mount();
    pick(root, 'landscape');
    await flush();
    submit(root);
    expect(root.querySelector('#banners-save').disabled).toBe(true);
    expect(root.querySelector('#banner-landscape-file').disabled).toBe(true);
    release('o1/n.webp');
    await flush();
    saveEventBanners.mockRejectedValueOnce(
      new BrandingError('This event is closed, so its banners cannot change.'),
    );
    uploadImage.mockResolvedValue('o1/n.webp');
    submit(root);
    await flush();
    await flush();
    expect(root.querySelector('#banners-feedback').textContent).toMatch(/closed/);
    expect(root.querySelector('#banners-save').disabled).toBe(false);
  });

  it('refuses to save while a pick is still being prepared', async () => {
    let finish;
    reencodeBanner.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { root } = await mount();
    pick(root, 'landscape');
    submit(root);
    expect(root.querySelector('#banners-feedback').textContent).toMatch(/finish preparing/);
    expect(saveEventBanners).not.toHaveBeenCalled();
    finish(new Blob(['b']));
  });

  it('Remove drops the banner from the draft and a late pick does not come back', async () => {
    let finish;
    reencodeBanner.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const { root } = await mount();
    pick(root, 'landscape');
    root.querySelector('#banner-landscape-remove').click();
    finish(new Blob(['b']));
    await flush();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
    expect(root.querySelector('.banner-preview-landscape').hidden).toBe(true);
  });

  it('removes both banners only after a confirmation', async () => {
    const { root } = await mount();
    root.querySelector('#banners-clear').click();
    expect(clearEventBanners).not.toHaveBeenCalled();
    root.querySelector('#banners-clear-confirm').click();
    await flush();
    await flush();
    expect(clearEventBanners).toHaveBeenCalledWith('e1', {});
  });

  it('with no branding in the plan the screen is read-only and says so', async () => {
    canAccess.mockReturnValue(false);
    const { root } = await mount();
    expect(root.textContent).toMatch(/does not include audience branding/);
    expect(root.querySelector('#banners-save').disabled).toBe(true);
    expect(root.querySelector('#banners-clear')).toBeNull();
  });

  it('a failed load offers Retry; a left screen writes nothing', async () => {
    loadEventBanners.mockRejectedValueOnce(new Error('offline'));
    const { root } = await mount();
    expect(root.textContent).toMatch(/could not load/);
    expect(root.querySelector('button').textContent).toBe('Retry');
    const { root: other, handle } = await mount();
    handle.unmount();
    other.replaceChildren();
    await flush();
    expect(other.children.length).toBe(0);
  });

  it('a newer pick of the same shape, or a pick of the other shape, never leaves Save refused', async () => {
    const finishers = [];
    reencodeBanner.mockImplementation(() => new Promise((resolve) => finishers.push(resolve)));
    uploadImage.mockResolvedValue('o1/n.webp');
    const { root } = await mount();
    pick(root, 'landscape'); // superseded by the next pick of the same shape
    pick(root, 'landscape');
    pick(root, 'portrait'); // another shape: must not cancel the landscape pick
    finishers.forEach((finish) => finish(new Blob(['b'], { type: 'image/webp' })));
    await flush();
    submit(root);
    await flush();
    await flush();
    expect(root.querySelector('#banners-feedback').textContent).toBe('Banners saved.');
    expect(uploadImage).toHaveBeenCalledTimes(2);
  });
});
