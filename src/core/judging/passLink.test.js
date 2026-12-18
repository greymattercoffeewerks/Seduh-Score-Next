import { it, expect } from 'vitest';
import { buildPassUrl, parsePassFragment } from './passLink.js';
const fake = 'x'.repeat(41) + '-_';
it('puts all 43 characters only in the fragment', () => {
  const url = new URL(buildPassUrl('https://example.test/', fake));
  expect(parsePassFragment(url.hash)).toBe(fake);
  url.hash = '';
  expect(url.href).toBe('https://example.test/judge/');
});
it('rejects malformed links without echoing their contents', () => {
  for (const bad of [fake.slice(1), fake + 'a', fake.slice(1) + '+', null]) {
    expect(buildPassUrl('https://example.test', bad)).toBeNull();
    expect(parsePassFragment('#/' + bad)).toBeNull();
  }
  for (const hash of [null, '#' + fake, '/' + fake, '#/' + fake + '?q'])
    expect(parsePassFragment(hash)).toBeNull();
  expect(buildPassUrl('https://example.test/?q=' + fake, fake)).toBeNull();
  expect(buildPassUrl('invalid', fake)).toBeNull();
});
