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

// Top-level rules only (not inside any at-rule), by brace matching: [{ selector, decls }], later declarations winning.
function topLevelRules(source) {
  const rules = [];
  let depth = 0;
  let head = 0;
  let open = -1;
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === '{') {
      if (depth === 0) open = i;
      depth += 1;
    } else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        const selector = source.slice(head, open).trim();
        const body = source.slice(open + 1, i);
        if (!selector.startsWith('@')) {
          const decls = {};
          for (const part of body.split(';')) {
            const [name, ...value] = part.split(':');
            if (name.trim() && value.length) decls[name.trim()] = value.join(':').trim();
          }
          rules.push({ selector, decls });
        }
        head = i + 1;
      }
    }
  }
  return rules;
}

// The vote buttons (`btn btn-primary tap-target td-vote`) were designed 4rem high with large text; the lone class lost
// both to `.btn` in the production CSS order, so they rendered .btn-sized.
describe('Throwdown vote buttons', () => {
  it('are styled by a top-level `.btn.td-vote` rule whose final min-height and font-size are the big ones', () => {
    const rules = topLevelRules(css).filter((r) => /\.td-vote\b/.test(r.selector));
    // every rule that names .td-vote names it with .btn (no lone class, alone or in a list)
    for (const rule of rules) {
      for (const sel of rule.selector.split(',')) {
        if (/\.td-vote\b/.test(sel)) expect(sel.trim()).toBe('.btn.td-vote');
      }
    }
    expect(css).not.toMatch(/(^|[\s,}])\.td-vote\s*[,{]/m);
    const decls = Object.assign({}, ...rules.map((r) => r.decls));
    expect(decls['min-height']).toBe('4rem');
    expect(decls['font-size']).toBe('var(--text-lg)');
    expect(rules.length).toBeGreaterThan(0);
  });
});
