import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { funnelLines, mountBtsFrame } from './btsFrame.js';

const PAGE = readFileSync('bts/index.html', 'utf8');
const FIELD = [17, 8, 4, 1];
const endOf = (d) => Number(d.match(/H([\d.]+)$/)[1]);

describe('the first live run, drawn', () => {
  it('draws one line per competitor and stops each where that competitor did', () => {
    const lines = funnelLines(FIELD);
    expect(lines).toHaveLength(17);
    const round = (line) => Math.floor(endOf(line.d) / 250);
    expect([0, 1, 2, 3].map((n) => lines.filter((l) => round(l) === n).length)).toEqual([
      9, 4, 3, 1,
    ]);
  });

  it('gives the gold line to exactly one, the one that reaches the end', () => {
    const lines = funnelLines(FIELD);
    const champions = lines.filter((l) => l.champion);
    expect(champions).toHaveLength(1);
    expect(endOf(champions[0].d)).toBe(Math.max(...lines.map((l) => endOf(l.d))));
  });
});

describe('the page frame', () => {
  beforeEach(() => {
    const parsed = new DOMParser().parseFromString(PAGE, 'text/html');
    document.body.className = parsed.body.className;
    document.body.innerHTML = parsed.body.innerHTML;
  });

  it('adds the site header and the arches to the band, and drops the static way back', () => {
    expect(document.querySelector('.bts-crumb')).not.toBeNull();
    mountBtsFrame(document.body, { askDiscovery: () => Promise.resolve(false) });
    const band = document.querySelector('[data-bts-band]');
    expect(band.querySelectorAll('.arches')).toHaveLength(1);
    expect(band.querySelector('.public-header a[href="/"]')).not.toBeNull();
    expect(document.querySelector('.bts-crumb')).toBeNull();
    expect(document.querySelectorAll('h1')).toHaveLength(1);
  });

  it('draws the run from the figures on the page, hidden from assistive tech', () => {
    // Not the real figures, so a drawing with 17, 8, 4, 1 written into it fails.
    const figures = document.querySelectorAll('.bts-funnel b');
    [9, 4, 2, 1].forEach((n, i) => (figures[i].textContent = String(n)));
    mountBtsFrame(document.body, { askDiscovery: () => Promise.resolve(false) });
    const drawing = document.querySelector('.bts-funnel .bts-run');
    expect(drawing.getAttribute('aria-hidden')).toBe('true');
    expect(drawing.querySelectorAll('path')).toHaveLength(9);
    expect(drawing.querySelectorAll('.is-champion')).toHaveLength(1);
  });
});
