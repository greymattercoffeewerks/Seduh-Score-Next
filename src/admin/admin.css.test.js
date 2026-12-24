// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(process.cwd(), 'src', 'admin', 'admin.css'), 'utf8');
const tokens = readFileSync(join(process.cwd(), 'src', 'ui', 'tokens', 'colors.css'), 'utf8');

describe('admin badges', () => {
  it('have no rule of their own (they are the core .status, so a state is a shape and not a local colour)', () => {
    expect(css).not.toMatch(/\.adm-badge[-\w[\]='"]*\s*[,{]/);
  });
});

describe('admin .stage-meta', () => {
  it('is styled with tokens (core/passwordForm.js emits it and the console loads no stylesheet that defines it)', () => {
    const rule = css.match(/(?:^|\n)\.stage-meta\s*\{([^}]*)\}/)?.[1];
    expect(rule).toBeTruthy();
    expect(rule).toMatch(/color:\s*var\(--color-text-secondary\)/);
    expect(rule).toMatch(/font-size:\s*var\(--text-sm\)/);
    expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    // a typo'd token would silently inherit
    const typography = readFileSync(
      join(process.cwd(), 'src', 'ui', 'tokens', 'typography.css'),
      'utf8',
    );
    expect(tokens).toContain('--color-text-secondary:');
    expect(typography).toContain('--text-sm:');
  });
});

describe('admin Menu button above 861px', () => {
  // The button is a `.btn` too, and in the production build components.css loads after admin.css (admin/index.html lists
  // it first, but the bundler orders the files its own way). A `display: none` that is no more specific than `.btn`
  // therefore loses, the Menu button shows next to the permanent rail and pressing it only dims the page (5.20.1).
  it('hides it, only inside the 861px media block, with a selector more specific than the single class `.btn`', () => {
    const start = css.indexOf('@media (min-width: 861px)');
    expect(start).toBeGreaterThan(-1);
    // the block, by brace matching (not "to the end of the file", which would let a rule outside it pass)
    let depth = 0;
    let end = css.indexOf('{', start);
    for (let i = end; i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') depth -= 1;
      if (depth === 0) {
        end = i;
        break;
      }
    }
    const wide = css.slice(start, end);
    const rule = wide.match(/([^{}]*adm-menu-toggle[^{}]*)\{\s*display:\s*none/);
    expect(rule).toBeTruthy();
    const classes = rule[1].match(/\.[a-z][\w-]*/gi) ?? [];
    expect(classes.length).toBeGreaterThanOrEqual(2);
    // and nothing outside it hides the button at every width
    const outside = css.slice(0, start) + css.slice(end);
    expect(outside).not.toMatch(/adm-menu-toggle[^{}]*\{[^}]*display:\s*none/);
  });
});
