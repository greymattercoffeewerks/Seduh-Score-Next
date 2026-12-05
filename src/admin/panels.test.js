import { describe, it, expect } from 'vitest';
import { PANELS } from './panels.js';

describe('the panel registry', () => {
  it('puts every panel in a rail section, and keeps sections contiguous so a section is one block', () => {
    const seen = [];
    for (const panel of PANELS) {
      expect(typeof panel.group).toBe('string');
      expect(panel.group.length).toBeGreaterThan(0);
      if (seen[seen.length - 1] !== panel.group) {
        expect(seen).not.toContain(panel.group);
        seen.push(panel.group);
      }
    }
    expect(seen).toEqual(['Platform', 'Oversight', 'Account']);
  });
  it('has unique routes and ids', () => {
    expect(new Set(PANELS.map((p) => p.route)).size).toBe(PANELS.length);
    expect(new Set(PANELS.map((p) => p.id)).size).toBe(PANELS.length);
  });
});
