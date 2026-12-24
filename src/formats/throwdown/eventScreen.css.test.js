// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Comments stripped, so a commented-out rule cannot satisfy a match.
const css = readFileSync(
  join(process.cwd(), 'src', 'formats', 'throwdown', 'eventScreen.css'),
  'utf8',
).replace(/\/\*[\s\S]*?\*\//g, '');

// The body of the first `@media print { ... }`, by brace matching, and the file without it.
function split(source, head) {
  const start = source.indexOf(head);
  let depth = 0;
  let open = source.indexOf('{', start);
  let end = open;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    if (source[i] === '}') depth -= 1;
    if (depth === 0) {
      end = i;
      break;
    }
  }
  return {
    inside: source.slice(open + 1, end),
    outside: source.slice(0, start) + source.slice(end + 1),
  };
}

// The two Results-screen buttons are `.btn` too, and in the production build components.css loads AFTER this file (the
// dev server loads it before), so a rule on the lone class loses to `.btn` there and they printed. Two classes win in
// either order.
describe('Throwdown print rule on elements that are also .btn', () => {
  const { inside, outside } = split(css, '@media print');

  it('hides `.btn.td-no-print` inside the print block, and keeps the lone class for the publish card', () => {
    expect(inside).toMatch(/\.btn\.td-no-print[^{]*\{\s*display:\s*none/);
    expect(inside).toMatch(/(^|,)\s*\.td-no-print\s*\{\s*display:\s*none/m);
  });

  it('never hides it outside print (it would disappear on screen)', () => {
    expect(outside).not.toMatch(/td-no-print[^{}]*\{[^}]*display:\s*none/);
  });
});
