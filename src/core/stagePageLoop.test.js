import { describe, it, expect, vi, afterEach } from 'vitest';
import { createStagePageLoop } from './stagePageLoop.js';
import { renderScreenFrame } from './stageDisplay.js';
import { markRankRow } from './rankMotion.js';

afterEach(() => {
  vi.useRealTimers();
});

const page = (label, render = () => [document.createTextNode(`body of ${label}`)]) => ({
  label,
  render,
});

function setup(options = {}) {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-09T10:00:00.000Z'));
  const frame = renderScreenFrame();
  const loop = createStagePageLoop(frame, { dwellMs: 10_000, ...options });
  return { frame, loop };
}

describe('createStagePageLoop', () => {
  it('paints the first page at once: its content, its label in the footer, and the ring counting down', () => {
    const { frame, loop } = setup();
    loop.show([page('Up next'), page('Standings')]);
    expect(frame.main.textContent).toBe('body of Up next');
    expect(frame.footerStart.textContent).toBe('Up next');
    expect(frame.footerEnd.querySelector('svg')).not.toBeNull();
    loop.destroy();
  });

  it('moves to the next page after the dwell, and wraps round to the first', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B'), page('C')]);
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of B');
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of C');
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of A');
    expect(frame.footerStart.textContent).toBe('A');
    loop.destroy();
  });

  it('does not move on before the dwell has passed', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    vi.advanceTimersByTime(9_999);
    expect(frame.main.textContent).toBe('body of A');
    loop.destroy();
  });

  it('a single page does not rotate, has no ring and sets no timer', () => {
    const { frame, loop } = setup();
    loop.show([page('Only')]);
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    expect(frame.footerEnd.childNodes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(frame.main.textContent).toBe('body of Only');
    loop.destroy();
  });

  it('removes the ring when new pages leave only one', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    expect(frame.footerEnd.querySelector('svg')).not.toBeNull();
    loop.show([page('Only')]);
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    // the ring's own tick and the old page timer are both stopped, not just detached
    expect(vi.getTimerCount()).toBe(0);
    loop.destroy();
  });

  it('draws the ring over the dwell the loop was built with, counting down as time passes', () => {
    const { frame, loop } = setup({ dwellMs: 2_000 });
    loop.show([page('A'), page('B')]);
    expect(frame.footerEnd.querySelector('.stage-ring-count').textContent).toBe('2');
    vi.advanceTimersByTime(1_000);
    expect(frame.footerEnd.querySelector('.stage-ring-count').textContent).toBe('1');
    loop.destroy();
  });

  it('shows the footer text and page labels as text, never markup', () => {
    const { frame, loop } = setup();
    loop.show([page('<b>x</b>')], { footerFor: () => '<i>y</i>' });
    expect(frame.footerStart.querySelector('i, b')).toBeNull();
    expect(frame.footerStart.textContent).toBe('<i>y</i>');
    loop.destroy();
  });

  it('showing no pages empties the frame and stops everything, so an old page is never left up', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    expect(frame.main.textContent).toBe('body of A');
    loop.show([]);
    expect(frame.main.childNodes).toHaveLength(0);
    expect(frame.footerStart.textContent).toBe('');
    expect(frame.footerEnd.childNodes).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(frame.main.childNodes).toHaveLength(0);
    // and a loop can start again afterwards
    loop.show([page('Z')]);
    expect(frame.main.textContent).toBe('body of Z');
    loop.destroy();
  });

  it('can be destroyed before it ever shows anything', () => {
    const { loop } = setup();
    expect(() => loop.destroy()).not.toThrow();
  });

  it('runs onPage before each page is painted, with the page and its index', () => {
    const { frame, loop } = setup();
    const seen = [];
    loop.show([page('A'), page('B')], {
      onPage(p, index) {
        seen.push([p.label, index, frame.main.textContent]);
      },
    });
    vi.advanceTimersByTime(10_000);
    // each call saw the PREVIOUS content: it runs first, then the page is painted
    expect(seen).toEqual([
      ['A', 0, ''],
      ['B', 1, 'body of A'],
    ]);
    loop.destroy();
  });

  it("takes the footer text from the caller's footerFor, which sees the page and index", () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')], {
      footerFor: (p, index) => `${p.label} #${index + 1} · who is next`,
    });
    expect(frame.footerStart.textContent).toBe('A #1 · who is next');
    vi.advanceTimersByTime(10_000);
    expect(frame.footerStart.textContent).toBe('B #2 · who is next');
    loop.destroy();
  });

  it('restarts from the first page when shown new pages', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of B');
    loop.show([page('X'), page('Y')]);
    expect(frame.main.textContent).toBe('body of X');
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of Y');
    loop.destroy();
  });

  it('stops the OLD rotator when shown new pages: shown mid-dwell, the old timer must not repaint over the new page', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    vi.advanceTimersByTime(1_000);
    loop.show([page('X'), page('Y')]);
    // one page timer and one ring tick: nothing doubled
    expect(vi.getTimerCount()).toBe(2);
    // the old rotator would fire 9 s after this point and paint B over X; the new one is not due until 10 s
    vi.advanceTimersByTime(9_000);
    expect(frame.main.textContent).toBe('body of X');
    vi.advanceTimersByTime(1_000);
    expect(frame.main.textContent).toBe('body of Y');
    loop.destroy();
  });

  it('destroy() stops everything: no timer is left to touch the frame afterwards', () => {
    const { frame, loop } = setup();
    loop.show([page('A'), page('B')]);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    loop.destroy();
    expect(vi.getTimerCount()).toBe(0);
    const before = frame.main.textContent;
    vi.advanceTimersByTime(60_000);
    expect(frame.main.textContent).toBe(before);
  });

  it('renders a page only when it is shown, not when the loop is built', () => {
    const { loop } = setup();
    const renders = [];
    loop.show([
      page('A', () => {
        renders.push('A');
        return [];
      }),
      page('B', () => {
        renders.push('B');
        return [];
      }),
    ]);
    expect(renders).toEqual(['A']);
    vi.advanceTimersByTime(10_000);
    expect(renders).toEqual(['A', 'B']);
    loop.destroy();
  });

  it('holds each page for the dwell it was built with', () => {
    const { frame, loop } = setup({ dwellMs: 2_000 });
    loop.show([page('A'), page('B')]);
    vi.advanceTimersByTime(2_000);
    expect(frame.main.textContent).toBe('body of B');
    loop.destroy();
  });
});

describe('createStagePageLoop: rank motion', () => {
  it('redraws a page through core/rankMotion: a marked value that changed ticks in', () => {
    const { frame, loop } = setup();
    const row = (value) => {
      const tr = document.createElement('div');
      const cell = document.createElement('span');
      cell.textContent = value;
      markRankRow(tr, 'Cupper A', [cell]);
      tr.append(cell);
      return [tr];
    };
    loop.show([page('One', () => row('1')), page('Two', () => row('2'))]);
    expect(frame.main.querySelector('.rank-tick')).toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(frame.main.querySelector('span').classList.contains('rank-tick')).toBe(true);
    loop.destroy();
  });
});

describe('the event banner page (BRANDING-SPEC D-BR3)', () => {
  const URL_L = 'https://x.supabase.co/l.webp';
  function bannerSource(initial = null) {
    let current = initial;
    const listeners = new Set();
    return {
      current: () => current,
      subscribe: (cb) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      set(next) {
        current = next;
        for (const cb of listeners) cb();
      },
      count: () => listeners.size,
    };
  }

  it('adds the banner as the last page, with an empty footer and no ring of its own for one page', () => {
    const source = bannerSource({ url: URL_L, alt: 'Night' });
    const { frame, loop } = setup({ banner: source });
    loop.show([page('Up next'), page('Standings')]);
    vi.advanceTimersByTime(20_000);
    const image = frame.main.querySelector('img.stage-banner-image');
    expect(image.getAttribute('src')).toBe(URL_L);
    expect(image.getAttribute('alt')).toBe('Night');
    expect(frame.footerStart.textContent).toBe('');
    vi.advanceTimersByTime(10_000);
    expect(frame.main.textContent).toBe('body of Up next');
    loop.destroy();
  });

  it('adds nothing without a banner, and nothing to a loop that has no pages (the display is not idle)', () => {
    const none = setup({ banner: bannerSource(null) });
    none.loop.show([page('A'), page('B')]);
    vi.advanceTimersByTime(10_000);
    vi.advanceTimersByTime(10_000);
    expect(none.frame.main.querySelector('img')).toBeNull();
    none.loop.destroy();
    const empty = setup({ banner: bannerSource({ url: URL_L, alt: '' }) });
    empty.loop.show([]);
    expect(empty.frame.main.childElementCount).toBe(0);
    empty.loop.destroy();
  });

  it('starts again on the same pages, with the banner, when one arrives while the loop runs, and without it when it is cleared', () => {
    const source = bannerSource(null);
    const { frame, loop } = setup({ banner: source });
    loop.show([page('A')]);
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    source.set({ url: URL_L, alt: '' });
    expect(frame.main.textContent).toBe('body of A');
    expect(frame.footerEnd.querySelector('svg')).not.toBeNull();
    vi.advanceTimersByTime(10_000);
    expect(frame.main.querySelector('img')).not.toBeNull();
    source.set(null);
    expect(frame.main.textContent).toBe('body of A');
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    loop.destroy();
    expect(source.count()).toBe(0);
  });

  it('a picture that will not load is dropped from the rotation: no blank page, and it is not offered again', () => {
    const { frame, loop } = setup({ banner: bannerSource({ url: URL_L, alt: '' }) });
    loop.show([page('A')]);
    vi.advanceTimersByTime(10_000);
    frame.main.querySelector('img').dispatchEvent(new Event('error'));
    expect(frame.main.textContent).toBe('body of A');
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(frame.main.querySelector('img')).toBeNull();
    loop.show([page('A')]);
    expect(frame.footerEnd.querySelector('svg')).toBeNull();
    loop.destroy();
  });
});

describe('the sponsors page (Branding+)', () => {
  const SPONSORS = [
    { name: 'Acme Roasters', logoUrl: 'https://x.supabase.co/a.png' },
    { name: 'Beta', logoUrl: 'https://x.supabase.co/b.webp' },
  ];
  const source = (sponsors) => ({
    current: () => null,
    sponsors: () => sponsors,
    subscribe: () => () => {},
  });

  it('adds one page after the others, with every sponsor, the footer saying Sponsors', () => {
    const { frame, loop } = setup({ banner: source(SPONSORS) });
    loop.show([page('A')]);
    vi.advanceTimersByTime(10_000);
    const logos = [...frame.main.querySelectorAll('img.stage-sponsor-logo')];
    expect(logos.map((img) => [img.getAttribute('alt'), img.getAttribute('src')])).toEqual(
      SPONSORS.map((s) => [s.name, s.logoUrl]),
    );
    expect(frame.main.textContent).toContain('Our sponsors');
    expect(frame.footerStart.textContent).toBe('Sponsors');
    loop.destroy();
  });

  it('adds nothing without sponsors, and nothing to a loop that has no pages', () => {
    const none = setup({ banner: source([]) });
    none.loop.show([page('A')]);
    vi.advanceTimersByTime(30_000);
    expect(none.frame.main.textContent).toBe('body of A');
    none.loop.destroy();
    const empty = setup({ banner: source(SPONSORS) });
    empty.loop.show([]);
    expect(empty.frame.main.childNodes).toHaveLength(0);
    empty.loop.destroy();
  });

  it('shows a sponsor whose logo will not load by its name, so no sponsor goes missing', () => {
    const { frame, loop } = setup({ banner: source(SPONSORS) });
    loop.show([page('A')]);
    vi.advanceTimersByTime(10_000);
    frame.main.querySelector('img.stage-sponsor-logo').dispatchEvent(new Event('error'));
    expect(frame.main.querySelectorAll('.stage-sponsor')).toHaveLength(2);
    expect(frame.main.querySelector('.stage-sponsor-name').textContent).toBe('Acme Roasters');
    loop.destroy();
  });
});
