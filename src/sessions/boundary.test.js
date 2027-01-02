import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Owner decision 2026-12-29: Sessions may use src/core and never a competition format. The pure logic files must also
// stay free of the DOM, network and storage (the same code a database door will check).
const ROOT = 'src/sessions';
const files = (dir) =>
  readdirSync(dir).flatMap((n) => {
    const full = join(dir, n);
    return statSync(full).isDirectory()
      ? files(full)
      : /\.js$/.test(n) && !/\.test\.js$/.test(n)
        ? [full]
        : [];
  });

describe('src/sessions boundary', () => {
  it('imports nothing from src/formats, community, tools, admin or marketing', () => {
    for (const f of files(ROOT)) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/from\s+['"][^'"]*\/(formats|community|tools|admin|marketing)\//);
    }
  });
  it('the pure logic has no DOM, network or storage', () => {
    for (const n of ['limits', 'scales', 'descriptors', 'session', 'tally', 'summary']) {
      const text = readFileSync(join(ROOT, `${n}.js`), 'utf8');
      expect(text, n).not.toMatch(
        /\bdocument\b|\bwindow\b|\bfetch\s*\(|localStorage|sessionStorage|indexedDB|supabase/,
      );
    }
  });
  it('never writes to public_results', () => {
    for (const f of files(ROOT)) expect(readFileSync(f, 'utf8'), f).not.toMatch(/public_results/);
  });
});
