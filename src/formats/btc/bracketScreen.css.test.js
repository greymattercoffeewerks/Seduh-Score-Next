// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(process.cwd(), 'src', 'formats', 'btc', 'bracketScreen.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

describe('BTC seeding move buttons', () => {
  // They are `.btn` too, and in the production build components.css loads after this file, so the lone class lost its
  // padding to `.btn`. `.btn.btc-seeding-move` wins in either order, and must still carry the padding.
  it('are styled with `.btn.btc-seeding-move`, padding included', () => {
    expect(css).not.toMatch(/(^|[\s,}])\.btc-seeding-move\s*\{/m);
    const body = css.match(/\.btn\.btc-seeding-move\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(body).toMatch(/padding:\s*var\(--space-2\) var\(--space-3\)/);
    expect(body).toMatch(/min-height:/);
  });
});
