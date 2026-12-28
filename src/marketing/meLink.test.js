import { describe, it, expect, vi } from 'vitest';
import { meLinkSection, LINK_MESSAGES } from './meLink.js';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function setup(over = {}) {
  const api = {
    loadLinkRequests: vi.fn(async () => ({ ok: true, data: [] })),
    askLinkResults: vi.fn(async () => ({ ok: true })),
    mergeCode: vi.fn(async () => ({ ok: true, data: 'ABCDEF123456' })),
    askMerge: vi.fn(async () => ({ ok: true })),
    withdrawLinkRequest: vi.fn(async () => ({ ok: true })),
    ...over,
  };
  const root = meLinkSection({ api });
  document.body.replaceChildren(root);
  const submit = async (id, value) => {
    const input = root.querySelector(`#${id}`);
    input.value = value;
    input.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await tick();
  };
  const status = () =>
    [...root.querySelectorAll('[role="status"]')].map((n) => n.textContent).join('');
  return { api, root, submit, status };
}

describe('meLinkSection', () => {
  it('sends the phone number trimmed and clears it', async () => {
    const t = setup();
    await t.submit('me-link-phone', ' +673 812 3456 ');
    expect(t.api.askLinkResults).toHaveBeenCalledWith('+673 812 3456');
    expect(t.root.querySelector('#me-link-phone').value).toBe('');
    expect(t.status()).toMatch(/request sent/i);
  });

  it('keeps what was typed and says why when refused', async () => {
    const t = setup({
      askMerge: async () => ({ ok: false, hint: 'merge_code_invalid' }),
    });
    await t.submit('me-link-code', 'NOPE');
    expect(t.root.querySelector('#me-link-code').value).toBe('NOPE');
    expect(t.status()).toBe(LINK_MESSAGES.merge_code_invalid);
    // beside the button that was pressed, not at the top of the section
    const form = t.root.querySelector('#me-link-code').form;
    expect(form.querySelector('[role="status"]').textContent).toBe(
      LINK_MESSAGES.merge_code_invalid,
    );
  });

  it('shows the code to carry to the other Seduh ID', async () => {
    const t = setup();
    [...t.root.querySelectorAll('button')].find((b) => b.textContent === 'Make a code').click();
    await tick();
    expect(t.root.querySelector('[data-code]').textContent).toContain('ABCDEF123456');
  });

  it('lists requests, and only a waiting one can be cancelled', async () => {
    const t = setup({
      loadLinkRequests: vi.fn(async () => ({
        ok: true,
        data: [
          { id: 2, kind: 'account', status: 'pending', other_handle: 'ali' },
          { id: 1, kind: 'results', status: 'rejected' },
        ],
      })),
    });
    await tick();
    const rows = [...t.root.querySelectorAll('li')];
    expect(rows[0].textContent).toContain('Join with @ali: Waiting');
    expect(rows[1].textContent).toContain('Not matched');
    expect(rows[1].querySelector('button')).toBeNull();
    rows[0].querySelector('button').click();
    await tick();
    expect(t.api.withdrawLinkRequest).toHaveBeenCalledWith(2);
  });
});
