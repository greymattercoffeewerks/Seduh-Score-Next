import { describe, it, expect, vi } from 'vitest';
import { mountEventInfo } from './eventInfoScreen.js';
import { toForm } from './eventInfoSetupScreen.js';
import { safeHttpsUrl, uploadRules, MAX_RULES_BYTES } from './eventInfoApi.js';

const INFO = {
  org_name: 'Sample Organiser',
  event_name: 'Sample Cup',
  is_test: false,
  when: 'Sat 23 Jan',
  venue: 'Sample Hall',
  map_url: 'javascript:alert(1)',
  about: '<img src=x onerror=alert(1)>',
  has_briefing_link: true,
  has_registration: true,
  closed_reason: null,
  show_places: true,
  place_limit: 16,
  taken: 10,
  updates: [],
};

function fakeClient(info, briefing = null) {
  return {
    rpc: vi.fn(async (name) => ({
      data: name === 'public_event_info' ? info : briefing,
      error: null,
    })),
  };
}

async function mount(info, briefing) {
  const root = document.createElement('div');
  document.body.replaceChildren(root);
  const client = fakeClient(info, briefing);
  await mountEventInfo(root, { orgSlug: 'sample', eventId: 'e1', client });
  return { root, client };
}

describe('the public info page', () => {
  it('shows the organiser words as text, the bar, and a Register link; never an unsafe link', async () => {
    const { root } = await mount(INFO);
    expect(root.querySelector('h1').textContent).toBe('Sample Cup');
    expect(root.textContent).toContain('6 of 16 places left');
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
    expect([...root.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '#/register/sample/e1',
    ]);
  });

  it('when full, says so and offers no Register link', async () => {
    const { root } = await mount({ ...INFO, taken: 16, closed_reason: 'full' });
    expect(root.textContent).toContain('Registration is full.');
    expect(root.querySelector('a[href="#/register/sample/e1"]')).toBeNull();
  });

  it('asks for the briefing link with the reference, and shows it only when one comes back', async () => {
    const { root, client } = await mount(INFO, 'https://meet.example/abc');
    root.querySelector('#info-ref').value = ' SS-2345-6789 ';
    root.querySelector('.info-briefing form').requestSubmit();
    await vi.waitFor(() =>
      expect(root.querySelector('a[href="https://meet.example/abc"]')).not.toBeNull(),
    );
    expect(client.rpc).toHaveBeenLastCalledWith('public_event_briefing_link', {
      p_org_slug: 'sample',
      p_event_id: 'e1',
      p_reference: 'SS-2345-6789',
    });
  });

  it('says when a reference matches nothing', async () => {
    const { root } = await mount(INFO, null);
    root.querySelector('#info-ref').value = 'SS-0000-0000';
    root.querySelector('.info-briefing form').requestSubmit();
    await vi.waitFor(() =>
      expect(root.textContent).toContain('No registration found with that reference number.'),
    );
  });

  it('an unpublished or unknown page shows nothing about the event', async () => {
    const { root } = await mount(null);
    expect(root.textContent).toContain('This page could not be found.');
    expect(root.querySelector('.places, form, .info-briefing')).toBeNull();
  });
});

describe('the organiser side', () => {
  it('starts a new page from the event venue and city', () => {
    expect(toForm(null, { venue: 'Hall', city: 'Bandar' }).venue).toBe('Hall, Bandar');
    expect(toForm({ venue_text: null }, { venue: 'Hall' }).venue).toBe('');
  });
  it('only https links are used', () => {
    expect(safeHttpsUrl('http://x.example')).toBeNull();
    expect(safeHttpsUrl('https://x.example/a')).toBe('https://x.example/a');
  });
  it('refuses a file that is too big or not really a PDF before uploading', async () => {
    const client = { storage: { from: vi.fn() }, rpc: vi.fn() };
    const big = { size: MAX_RULES_BYTES + 1, type: 'application/pdf' };
    await expect(uploadRules('o', 'e', big, null, client)).rejects.toThrow('over 5 MB');
    const fake = {
      size: 10,
      type: 'application/pdf',
      slice: () => ({ text: async () => '<html' }),
    };
    await expect(uploadRules('o', 'e', fake, null, client)).rejects.toThrow('PDF file');
    expect(client.storage.from).not.toHaveBeenCalled();
  });
  it('removes a new upload only when the database clearly refused it', async () => {
    const pdf = {
      size: 10,
      name: 'r.pdf',
      type: 'application/pdf',
      slice: () => ({ text: async () => '%PDF-' }),
    };
    const run = async (error) => {
      const remove = vi.fn(async () => ({}));
      const client = {
        storage: { from: () => ({ upload: async () => ({ error: null }), remove }) },
        rpc: async () => ({ data: null, error }),
      };
      await expect(uploadRules('o', 'e', pdf, null, client)).rejects.toBe(error);
      return remove.mock.calls.length;
    };
    expect(await run({ code: '22023' })).toBe(1);
    expect(await run({ message: 'connection reset', code: '' })).toBe(0);
    expect(await run({ code: 'PGRST301' })).toBe(0);
  });
});
