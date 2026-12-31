import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COMMUNITY_HUB_HREF, COMMUNITY_TOOLS, otherCommunityTools } from './communityTools.js';
import { buildCommunityToolChrome } from './toolChrome.js';
import { communityToolStripCard } from './toolCard.js';

afterEach(() => {
  document.body.replaceChildren();
});

describe('the list of community tools', () => {
  it('has unique ids and addresses, and a one-line pitch for each', () => {
    expect(new Set(COMMUNITY_TOOLS.map((tool) => tool.id)).size).toBe(COMMUNITY_TOOLS.length);
    expect(new Set(COMMUNITY_TOOLS.map((tool) => tool.href)).size).toBe(COMMUNITY_TOOLS.length);
    for (const tool of COMMUNITY_TOOLS) {
      expect(tool.title).toBeTruthy();
      expect(tool.body).toBeTruthy();
      expect(tool.eyebrow).toBeTruthy();
    }
  });

  it('offers a tool every tool but itself, and never the widget download', () => {
    expect(otherCommunityTools('random-selector').map((tool) => tool.id)).toEqual([
      'timer',
      'guess-the-bean',
      'brew-planner',
      'throwdown-planner',
    ]);
    expect(otherCommunityTools('timer').map((tool) => tool.id)).not.toContain('timer');
    expect(otherCommunityTools('timer').map((tool) => tool.id)).not.toContain(
      'guess-the-bean-widget',
    );
  });

  it('is the one source the hub cards and the strip both read', async () => {
    const app = document.createElement('div');
    app.id = 'app';
    document.body.append(app);
    await import('./communityHub.js');
    const tabs = [...app.querySelectorAll('[role="tab"]')];
    expect(tabs.map((tab) => tab.childNodes[1].textContent)).toEqual(
      COMMUNITY_TOOLS.map((tool) => tool.title),
    );
    // Exactly one tab is selected at a time, and its panel carries the tool's own words and link.
    for (const [i, tool] of COMMUNITY_TOOLS.entries()) {
      tabs[i].click();
      expect(tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true')).toEqual([tabs[i]]);
      const panel = app.querySelector('#community-tool-panel');
      expect(panel.querySelector('h2').textContent).toBe(tool.title);
      expect(panel.querySelector('.community-detail-copy').textContent).toBe(tool.body);
      expect(panel.querySelector('a').getAttribute('href')).toBe(tool.href);
      expect(panel.getAttribute('aria-labelledby')).toBe(tabs[i].id);
    }

    // The strip on a tool page names the same tools with the same words as the hub does.
    const chrome = buildCommunityToolChrome({
      toolId: 'random-selector',
      toolName: 'Random Selector',
    });
    const stripCards = [...chrome.bottom.querySelectorAll('.ct-tool')];
    expect(stripCards).toHaveLength(4);
    for (const card of stripCards) {
      const tool = COMMUNITY_TOOLS.find((t) => t.href === card.getAttribute('href'));
      expect(tool).toBeDefined();
      expect(card.querySelector('.ct-tool-title').textContent).toBe(tool.title);
      expect(card.querySelector('.ct-tool-body').textContent).toBe(tool.body);
    }
  });
});

describe('the community tool chrome', () => {
  function build(options = {}) {
    const chrome = buildCommunityToolChrome({
      toolId: 'timer',
      toolName: 'Competition Timer',
      edition: 'Test edition',
      ...options,
    });
    document.body.append(chrome.top, chrome.bottom);
    return chrome;
  }

  it('gives a reusable frame without knowing the tool: header, breadcrumb, controls slot, strip, footer', () => {
    const chrome = build();
    expect(chrome.top.querySelector('.public-header')).not.toBeNull();
    const crumb = chrome.top.querySelector('nav[aria-label="Breadcrumb"]');
    expect(crumb.textContent).toBe('Community Tools/Competition Timer');
    expect(crumb.querySelector('a').getAttribute('href')).toBe(COMMUNITY_HUB_HREF);
    expect(crumb.querySelector('[aria-current="page"]').textContent).toBe('Competition Timer');
    expect(chrome.controls.closest('.ct-bar')).not.toBeNull();
    expect(chrome.bottom.querySelector('.ct-footer').textContent).toBe(
      'Seduh Score · Free community tools, no account needed' + 'Competition Timer · Test edition',
    );
  });

  it('leaves the current tool out of its own strip, and links the rest by their hub names', () => {
    const chrome = build({ toolId: 'timer' });
    const titles = [...chrome.bottom.querySelectorAll('.ct-tool-title')].map((n) => n.textContent);
    expect(titles).toEqual([
      'Guess the Bean',
      'Brew Planner',
      'Random Selector',
      'Throwdown Bracket Planner',
    ]);
    expect(chrome.bottom.querySelector('.ct-tool-open').textContent).toBe('Open Guess the Bean →');
    expect(chrome.bottom.querySelector('.ct-strip-all').getAttribute('href')).toBe('/community/');
    expect(chrome.bottom.querySelector('h2').textContent).toBe('Running an event? These help too.');
  });

  it('puts the header on the green band; the strip and footer follow the page', () => {
    const chrome = build();
    expect(chrome.top.getAttribute('data-surface')).toBe('field');
    expect(chrome.top.classList.contains('field-band')).toBe(true);
    expect(chrome.bottom.querySelector('[data-surface]')).toBeNull();
  });

  it("puts the tool's name on the band, and takes the band away while presenting", () => {
    const chrome = buildCommunityToolChrome({
      toolId: 'timer',
      toolName: 'Timer',
      title: 'Seduh Timer',
      lead: 'A countdown.',
    });
    const intro = chrome.top.querySelector('.ct-intro');
    expect(intro.querySelector('h1').textContent).toBe('Seduh Timer');
    expect(intro.textContent).toContain('A countdown.');
    expect(intro.hidden).toBe(false);
    chrome.setPresenting(true);
    expect(intro.hidden).toBe(true);
    expect(chrome.top.hasAttribute('data-surface')).toBe(false);
    expect(chrome.top.classList.contains('field-band')).toBe(false);
    chrome.setPresenting(false);
    expect(intro.hidden).toBe(false);
    expect(chrome.top.getAttribute('data-surface')).toBe('field');
  });

  it('has no heading of its own when the tool names its own views', () => {
    const chrome = build();
    expect(chrome.top.querySelector('h1')).toBeNull();
    expect(chrome.top.querySelector('.ct-intro').hidden).toBe(true);
  });

  it('hides everything but the controls while presenting, and shows it again after', () => {
    const chrome = build();
    chrome.controls.append(document.createElement('button'));
    chrome.setPresenting(true);
    expect(chrome.top.querySelector('.ct-header').hidden).toBe(true);
    expect(chrome.top.querySelector('.ct-crumbs').hidden).toBe(true);
    expect(chrome.bottom.querySelector('.ct-strip').hidden).toBe(true);
    expect(chrome.bottom.querySelector('.ct-footer').hidden).toBe(true);
    // The row and its controls stay, and the brand fills in for the hidden header.
    expect(chrome.controls.closest('.ct-bar').hidden).toBe(false);
    expect(chrome.top.querySelector('.ct-present-brand').hidden).toBe(false);
    chrome.setPresenting(false);
    expect(chrome.top.querySelector('.ct-header').hidden).toBe(false);
    expect(chrome.top.querySelector('.ct-present-brand').hidden).toBe(true);
  });

  it('drops the whole bar, brand and controls included, when the tool has no controls to keep', () => {
    const chrome = build();
    chrome.setPresenting(true, { keepBar: false });
    expect(chrome.top.querySelector('.ct-bar').hidden).toBe(true);
    expect(chrome.top.querySelector('.ct-header').hidden).toBe(true);
    expect(chrome.bottom.querySelector('.ct-strip').hidden).toBe(true);
    expect(chrome.top.querySelector('.ct-present-brand').hidden).toBe(true);
    chrome.setPresenting(false, { keepBar: false });
    expect(chrome.top.querySelector('.ct-bar').hidden).toBe(false);
  });

  it('keeps two builds independent, with no shared state', () => {
    const first = buildCommunityToolChrome({ toolId: 'timer', toolName: 'A' });
    const second = buildCommunityToolChrome({ toolId: 'brew-planner', toolName: 'B' });
    first.setPresenting(true);
    expect(second.top.querySelector('.ct-header').hidden).toBe(false);
  });
});

describe('the tool entries that adopt the chrome', () => {
  // vitest runs from the repo root. A tool that builds the chrome but whose HTML entry forgets one of the two sheets
  // renders an unstyled header and strip, and no unit test of the DOM would notice.
  const read = (path) => readFileSync(join(process.cwd(), path), 'utf8');
  const sheets = (html) =>
    [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  const FRAMED = [
    [
      'random-selector',
      'tools/random-selector/index.html',
      '/src/tools/random-selector/randomSelector.css',
    ],
    [
      'throwdown-planner',
      'tools/throwdown-planner/index.html',
      '/src/community/throwdown-planner/throwdownPlanner.css',
    ],
    ['timer', 'tools/timer/index.html', '/src/tools/timer/timer.css'],
    ['brew-planner', 'tools/brew-planner/index.html', '/src/tools/brew-planner/brewPlanner.css'],
    ['guess-the-bean', 'guess-the-bean/index.html', '/src/community/guess-the-bean/shared.css'],
  ];

  it.each(FRAMED)(
    '%s links the header sheet, then the chrome sheet, then its own',
    (_id, entry, own) => {
      const links = sheets(read(entry));
      const header = links.indexOf('/src/marketing/publicHeader.css');
      const chrome = links.indexOf('/src/community/toolChrome.css');
      expect(header, 'publicHeader.css').toBeGreaterThan(-1);
      expect(chrome, 'toolChrome.css').toBeGreaterThan(header);
      expect(links.indexOf(own), 'the tool sheet').toBeGreaterThan(chrome);
    },
  );

  it('names every framed tool in the list the strip reads', () => {
    for (const [id] of FRAMED) {
      expect(
        COMMUNITY_TOOLS.some((t) => t.id === id),
        id,
      ).toBe(true);
    }
  });

  it('leaves the Guess the Bean live display and participant page without the frame', () => {
    for (const entry of ['guess-the-bean/display/index.html', 'guess-the-bean/play/index.html']) {
      expect(sheets(read(entry)), entry).not.toContain('/src/community/toolChrome.css');
    }
  });
});

describe('the community tool strip card', () => {
  const tool = COMMUNITY_TOOLS.find((t) => t.id === 'brew-planner');

  it("writes the tool's name, pitch and address", () => {
    const card = communityToolStripCard(tool);
    expect(card.getAttribute('href')).toBe(tool.href);
    expect(card.textContent).toContain(tool.title);
    expect(card.textContent).toContain(tool.body);
    expect(card.querySelector('.ct-tool-open').textContent).toBe(`Open ${tool.title} →`);
  });

  it('marks an external download as noopener and uses its own link text', () => {
    const widget = COMMUNITY_TOOLS.find((t) => t.external);
    const card = communityToolStripCard(widget);
    expect(card.getAttribute('rel')).toBe('noopener');
    expect(card.querySelector('.ct-tool-open').textContent).toBe(widget.arrowText);
  });
});

describe('night mode in the tool chrome', () => {
  afterEach(() => {
    document.documentElement.removeAttribute('data-surface');
    localStorage.removeItem('seduh.consoleSurface');
  });

  it('has one compact Night switch in the header; it flips <html> and is hidden while presenting', () => {
    localStorage.removeItem('seduh.consoleSurface');
    const chrome = buildCommunityToolChrome({ toolId: 'timer', toolName: 'Timer' });
    document.body.append(chrome.top);
    const toggles = chrome.top.querySelectorAll('.console-surface-switch');
    expect(toggles).toHaveLength(1);
    expect(document.documentElement.hasAttribute('data-surface')).toBe(false);
    toggles[0].click();
    expect(document.documentElement.getAttribute('data-surface')).toBe('stage');
    expect(localStorage.getItem('seduh.consoleSurface')).toBe('night');
    chrome.setPresenting(true);
    expect(toggles[0].closest('[hidden]')).not.toBeNull();
    chrome.setPresenting(false);
    expect(toggles[0].closest('[hidden]')).toBeNull();
  });

  it('starts in night when this device chose night', () => {
    localStorage.setItem('seduh.consoleSurface', 'night');
    buildCommunityToolChrome({ toolId: 'timer', toolName: 'Timer' });
    expect(document.documentElement.getAttribute('data-surface')).toBe('stage');
  });
});

describe('the community hub tool picker', () => {
  async function mount(hash) {
    vi.resetModules();
    document.body.innerHTML = '<div id="app"></div>';
    window.location.hash = hash;
    await import('./communityHub.js');
    return document.querySelector('#app');
  }

  it('opens the tool named in the address, and the first tool for an unknown one', async () => {
    let app = await mount('#brew-planner');
    expect(app.querySelector('#community-tool-panel h2').textContent).toBe('Brew Planner');
    app = await mount('#nope');
    expect(app.querySelector('#community-tool-panel h2').textContent).toBe(
      COMMUNITY_TOOLS[0].title,
    );
  });

  it('writes the chosen tool into the address', async () => {
    const app = await mount('');
    app.querySelector('#community-tool-tab-random-selector').click();
    expect(window.location.hash).toBe('#random-selector');
  });

  it('moves between tools with the up and down arrows too', async () => {
    const app = await mount('');
    const first = app.querySelector('[role="tab"]');
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(app.querySelector('#community-tool-panel h2').textContent).toBe(
      COMMUNITY_TOOLS[1].title,
    );
  });
});
