// @vitest-environment node
import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A stylesheet that only a `.preview.html` harness links looks right in every preview picture and does nothing in the
// real product (the Throwdown dashboard's, found in the app on 2026-12-25). So every stylesheet under src/ has to be
// linked by a page visitors can open, or imported by a script or another stylesheet.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const list = (pattern) =>
  globSync(pattern, { cwd: ROOT, exclude: (f) => /node_modules|dist|android/.test(String(f)) })
    .map((f) => String(f).replaceAll('\\', '/'))
    .filter((f) => !/\.(preview|test)\./.test(f));

function loadedStylesheets() {
  const loaded = new Set();
  for (const page of list('**/*.html')) {
    const html = read(page).replace(/<!--[\s\S]*?-->/g, '');
    for (const [, href] of html.matchAll(/<link rel="stylesheet" href="\/([^"]+\.css)"/g))
      loaded.add(href);
  }
  for (const file of [...list('src/**/*.js'), ...list('src/**/*.css')]) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, path] of code.matchAll(/import\s+(?:url\()?['"](\.[^'"]+\.css)/g))
      loaded.add(join(dirname(file), path).replaceAll('\\', '/'));
  }
  return loaded;
}

describe('stylesheets reach the real pages', () => {
  it('no stylesheet is linked only by a preview harness', () => {
    const loaded = loadedStylesheets();
    const sheets = list('src/**/*.css');
    expect(sheets.length).toBeGreaterThan(50);
    expect(sheets.filter((sheet) => !loaded.has(sheet))).toEqual([]);
  });

  it('the console links the dashboard stylesheet of every format that has one', () => {
    const app = read('app/index.html').replace(/<!--[\s\S]*?-->/g, '');
    const dashboards = list('src/formats/*/eventDashboardScreen.css');
    expect(dashboards).toHaveLength(4);
    for (const sheet of dashboards) expect(app).toContain(`href="/${sheet}"`);
  });
});
