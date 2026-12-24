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
  it('hides it with a selector more specific than the single class `.btn`', () => {
    const wide = css.slice(css.indexOf('@media (min-width: 861px)'));
    const rule = wide.match(/([^{}]*adm-menu-toggle[^{}]*)\{\s*display:\s*none/);
    expect(rule).toBeTruthy();
    const classes = rule[1].match(/\.[a-z][\w-]*/gi) ?? [];
    expect(classes.length).toBeGreaterThanOrEqual(2);
  });
});
