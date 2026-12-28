import { afterEach, expect, it, vi } from 'vitest';
import { mountClaimsScreen, secretFromHash, sha256Hex } from './claimsScreen.js';

afterEach(() => document.body.replaceChildren());
const SECRET = 'cd'.repeat(32);
const data = {
  event_name: 'Sample Cup',
  placings: [
    { idx: 0, place: 1, name: '<b>Ali</b>', claimed: false, expired: false },
    { idx: 1, place: 2, name: 'Bea', claimed: true, expired: false },
    { idx: 2, place: 3, name: 'Cy', claimed: false, expired: true },
  ],
};
async function mount(over = {}) {
  const root = document.createElement('div');
  document.body.append(root);
  const call = vi.fn(async () => ({ ok: true, data }));
  const copy = vi.fn(async () => {});
  const screen = mountClaimsScreen(root, {
    hash: '#' + SECRET,
    call,
    copy,
    origin: 'https://e.test',
    ...over,
  });
  await screen.ready;
  return { root, call, copy };
}

it('reads the secret only from a 64-hex fragment', () => {
  expect(secretFromHash('#' + SECRET)).toBe(SECRET);
  for (const h of ['', '#', '#abc', '#' + SECRET + 'x', '#claim-result=' + SECRET, null])
    expect(secretFromHash(h)).toBeNull();
});

it('a bad address calls nothing and says so', async () => {
  const { root, call } = await mount({ hash: '#nope' });
  expect(call).not.toHaveBeenCalled();
  expect(root.textContent).toContain('not valid');
});

it('lists every placing as plain text, with a copy link only for those still open', async () => {
  const { root, call, copy } = await mount();
  expect(call).toHaveBeenCalledWith(SECRET);
  expect(root.textContent).toContain('<b>Ali</b>');
  expect(root.querySelector('li b')).toBeNull();
  expect(root.textContent).toContain('Claimed');
  expect(root.textContent).toContain('Expired');
  expect(root.querySelectorAll('button')).toHaveLength(1);
  root.querySelector('button').click();
  await Promise.resolve();
  const want = 'https://e.test/id/me/#claim-result=' + (await sha256Hex(SECRET + ':0'));
  expect(copy).toHaveBeenCalledWith(want);
  expect(want).toMatch(/#claim-result=[0-9a-f]{64}$/);
});

it('a refused or failed load is said in words and shows no links', async () => {
  for (const [hint, words] of [
    ['links_invalid', 'not valid'],
    ['offline', 'connection'],
  ]) {
    const { root } = await mount({ call: async () => ({ ok: false, hint }) });
    expect(root.textContent).toContain(words);
    expect(root.querySelector('button')).toBeNull();
  }
});
