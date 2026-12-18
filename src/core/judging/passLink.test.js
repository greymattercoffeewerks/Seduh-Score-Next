import { it, expect, vi, afterEach } from 'vitest';
import { buildPassUrl, parsePassFragment } from './passLink.js';
afterEach(() => vi.restoreAllMocks());
const fake = 'x'.repeat(41) + '-_';
it('puts all 43 characters only in the fragment', () => {
  const url = new URL(buildPassUrl('https://example.test/', fake));
  expect(parsePassFragment(url.hash)).toBe(fake);
  url.hash = '';
  expect(url.href).toBe('https://example.test/judge/');
});
it('rejects malformed links without echoing their contents', () => {
  const spies = ['log', 'warn', 'error'].map((key) =>
    vi.spyOn(console, key).mockImplementation(() => {}),
  );
  for (const bad of [fake.slice(1), fake + 'a', fake.slice(1) + '+', null]) {
    expect(buildPassUrl('https://example.test', bad)).toBeNull();
    expect(parsePassFragment('#/' + bad)).toBeNull();
  }
  for (const hash of [null, '#' + fake, '/' + fake, '#/' + fake + '?q'])
    expect(parsePassFragment(hash)).toBeNull();
  expect(buildPassUrl('https://example.test/?q=' + fake, fake)).toBeNull();
  expect(buildPassUrl('invalid', fake)).toBeNull();
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
});
