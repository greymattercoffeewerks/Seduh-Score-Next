// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('./brandingImage.js', async (importOriginal) => ({
  ...(await importOriginal()),
  reencodeLogo: vi.fn(),
}));
vi.mock('./entitlements.js', () => ({ canAccess: vi.fn(() => true) }));
vi.mock('./events.js', () => ({
  findEvent: vi.fn(async () => ({ id: 'e1', org_id: 'o1', name: 'Night Brew', format: 'btc' })),
  listEventsForOrg: vi.fn(async () => [
    { id: 'e1', name: 'Night Brew' },
    { id: 'e0', name: 'Last year' },
  ]),
}));
vi.mock('./brandingApi.js', async (importOriginal) => ({
  ...(await importOriginal()),
  loadEventSponsors: vi.fn(),
  saveEventSponsors: vi.fn(async () => {}),
  clearEventSponsors: vi.fn(async () => {}),
  uploadImage: vi.fn(),
}));

import { canAccess } from './entitlements.js';
import {
  loadEventSponsors,
  saveEventSponsors,
  clearEventSponsors,
  uploadImage,
} from './brandingApi.js';
import { reencodeLogo } from './brandingImage.js';
import { mountEventSponsorsScreen, validateSponsorName } from './eventSponsorsScreen.js';

const ACME = { name: 'Acme', path: 'o1/a.png', url: 'https://x.test/branding/o1/a.png' };
const BETA = { name: 'Beta', path: 'o1/b.png', url: 'https://x.test/branding/o1/b.png' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const client = {
  storage: {
    from: () => ({
      getPublicUrl: (p) => ({ data: { publicUrl: `https://x.test/branding/${p}` } }),
    }),
  },
};

async function mount(options = {}) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const handle = await mountEventSponsorsScreen(root, { eventId: 'e1', client, ...options });
  return { root, handle };
}
function fill(root, { name = 'New Roast', tick = true, file = true } = {}) {
  const nameInput = root.querySelector('#sponsor-name');
  nameInput.value = name;
  nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  if (file) {
    Object.defineProperty(root.querySelector('#sponsor-file'), 'files', {
      value: [new File(['x'], 'l.png', { type: 'image/png' })],
      configurable: true,
    });
  }
  const box = root.querySelector('#sponsor-permission');
  box.checked = tick;
  box.dispatchEvent(new Event('change', { bubbles: true }));
}
const click = (root, selector) => root.querySelector(selector).click();

beforeEach(() => {
  vi.clearAllMocks();
  canAccess.mockReturnValue(true);
  loadEventSponsors.mockImplementation(async (id) =>
    id === 'e1' ? [ACME, BETA] : [BETA, { ...ACME, path: 'o1/z.png', name: 'Zed' }],
  );
});

describe('validateSponsorName', () => {
  it('needs a name of at most 60 characters with no control characters', () => {
    expect(validateSponsorName('  ')).toMatch(/Enter/);
    expect(validateSponsorName('a'.repeat(61))).toMatch(/at most 60/);
    expect(validateSponsorName('a\nb')).toMatch(/control/);
    expect(validateSponsorName('Acme')).toBeNull();
  });
});

describe('the event sponsors screen', () => {
  it('lists the saved sponsors in order, says permission is on record, and focuses the heading', async () => {
    const { root } = await mount();
    expect([...root.querySelectorAll('.sponsor-row strong')].map((n) => n.textContent)).toEqual([
      'Acme',
      'Beta',
    ]);
    expect(root.textContent).toContain('Permission is on record');
    expect(document.activeElement.id).toBe('sponsors-heading');
    expect(root.querySelector('#sponsors-save').disabled).toBe(true);
  });

  it('moves and removes rows, then saves the list in order without a tick for the saved logos', async () => {
    const { root } = await mount();
    click(root, '#sponsor-down-0');
    expect([...root.querySelectorAll('.sponsor-row strong')].map((n) => n.textContent)).toEqual([
      'Beta',
      'Acme',
    ]);
    expect(root.querySelector('#sponsors-save').disabled).toBe(false);
    click(root, '#sponsors-save');
    await flush();
    expect(saveEventSponsors).toHaveBeenCalledWith(
      'e1',
      [
        expect.objectContaining({ name: 'Beta', path: 'o1/b.png', permission: false }),
        expect.objectContaining({ name: 'Acme', path: 'o1/a.png', permission: false }),
      ],
      client,
    );
  });

  it('adds a sponsor: makes the logo small, uploads it for this event as a sponsor logo, lists it with its tick', async () => {
    reencodeLogo.mockResolvedValue(new Blob(['b'], { type: 'image/webp' }));
    uploadImage.mockResolvedValue('o1/new.webp');
    const { root } = await mount();
    fill(root);
    click(root, '#sponsor-add');
    await flush();
    expect(uploadImage).toHaveBeenCalledWith(
      'o1',
      expect.any(Blob),
      { kind: 'sponsor_logo', eventId: 'e1' },
      client,
    );
    expect([...root.querySelectorAll('.sponsor-row strong')].map((n) => n.textContent)).toEqual([
      'Acme',
      'Beta',
      'New Roast',
    ]);
    click(root, '#sponsors-save');
    await flush();
    const sent = saveEventSponsors.mock.calls[0][1];
    expect(sent[2]).toMatchObject({ name: 'New Roast', path: 'o1/new.webp', permission: true });
    expect(sent[0].permission).toBe(false);
  });

  it('will not add a logo without a name, a file or the permission tick, and uploads nothing', async () => {
    const { root } = await mount();
    for (const options of [{ name: '' }, { file: false }, { tick: false }]) {
      fill(root, options);
      click(root, '#sponsor-add');
      await flush();
      expect(root.querySelector('#sponsors-status').dataset.tone).toBe('error');
    }
    expect(uploadImage).not.toHaveBeenCalled();
    expect(reencodeLogo).not.toHaveBeenCalled();
  });

  it('keeps focus in the row when a move reaches the end of the list', async () => {
    const { root } = await mount();
    root.querySelector('#sponsor-down-0').focus();
    click(root, '#sponsor-down-0');
    const active = document.activeElement;
    expect(active).not.toBe(document.body);
    expect(root.querySelector('#sponsor-row-1').contains(active)).toBe(true);
  });

  it('never ends with more than twelve when a copy lands while a logo is on its way', async () => {
    loadEventSponsors.mockImplementation(async (id) =>
      id === 'e1'
        ? Array.from({ length: 11 }, (_, n) => ({ ...ACME, name: `S${n}`, path: `o1/${n}.png` }))
        : [{ ...ACME, name: 'Zed', path: 'o1/zed.png' }],
    );
    let finishUpload;
    reencodeLogo.mockResolvedValue(new Blob(['b'], { type: 'image/webp' }));
    uploadImage.mockImplementation(() => new Promise((resolve) => (finishUpload = resolve)));
    const { root } = await mount();
    fill(root);
    click(root, '#sponsor-add');
    await flush();
    click(root, '#sponsor-copy');
    await flush();
    finishUpload('o1/new.webp');
    await flush();
    expect(root.querySelectorAll('.sponsor-row').length).toBeLessThanOrEqual(12);
  });

  it('stops at twelve sponsors', async () => {
    loadEventSponsors.mockResolvedValue(
      Array.from({ length: 12 }, (_, n) => ({ ...ACME, name: `S${n}`, path: `o1/${n}.png` })),
    );
    const { root } = await mount();
    expect(root.querySelector('#sponsor-add').disabled).toBe(true);
    expect(root.textContent).toContain('most you can list is 12');
  });

  it('copies another event’s sponsors only after the box is ticked, skipping any already listed, and marks them to be ticked', async () => {
    const { root } = await mount();
    root.querySelector('#sponsor-copy-from').value = 'e0';
    root.querySelector('#sponsor-copy-from').dispatchEvent(new Event('change', { bubbles: true }));
    click(root, '#sponsor-copy');
    await flush();
    expect(loadEventSponsors).toHaveBeenCalledTimes(1); // only the screen's own load
    const box = root.querySelector('#sponsor-copy-ok');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    click(root, '#sponsor-copy');
    await flush();
    expect([...root.querySelectorAll('.sponsor-row strong')].map((n) => n.textContent)).toEqual([
      'Acme',
      'Beta',
      'Zed',
    ]);
    click(root, '#sponsors-save');
    await flush();
    expect(saveEventSponsors.mock.calls[0][1][2]).toMatchObject({ name: 'Zed', permission: true });
  });

  it('removes everything only after a second tap', async () => {
    const { root } = await mount();
    click(root, '#sponsors-clear');
    expect(clearEventSponsors).not.toHaveBeenCalled();
    click(root, '#sponsors-clear-confirm');
    await flush();
    expect(clearEventSponsors).toHaveBeenCalledWith('e1', client);
  });

  it('without the Branding+ plan, still shows and removes, but cannot add or save', async () => {
    canAccess.mockReturnValue(false);
    const { root } = await mount();
    expect(root.textContent).toContain('Branding+');
    expect(root.querySelector('#sponsor-add')).toBeNull();
    expect(root.querySelector('#sponsors-save')).toBeNull();
    expect(root.querySelector('#sponsors-clear')).not.toBeNull();
  });

  it('writes nothing to the page once the screen has been left', async () => {
    let release;
    loadEventSponsors.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    const root = document.createElement('div');
    document.body.replaceChildren(root);
    const controller = new AbortController();
    const pending = mountEventSponsorsScreen(root, {
      eventId: 'e1',
      client,
      signal: controller.signal,
    });
    await flush();
    const before = root.innerHTML;
    controller.abort();
    release([ACME]);
    await pending;
    expect(root.innerHTML).toBe(before);
  });
});
