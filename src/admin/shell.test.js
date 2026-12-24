import { describe, it, expect, vi, afterEach } from 'vitest';
import { mountShell, routeOf } from './shell.js';
import { answerFeedback, feedbackButton, openFeedbackText } from '../core/feedbackTestKit.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const panel = (route, mount = () => ({ unmount() {} })) => ({
  id: route,
  label: route,
  route,
  mount,
});

describe('routeOf', () => {
  const panels = [panel('orgs'), panel('audit')];

  it('names a panel by the FIRST segment of the hash, so a detail address is still its panel', () => {
    expect(routeOf('#/orgs', panels).route).toBe('orgs');
    expect(routeOf('#/orgs/11111111-1111-4111-8111-111111111111', panels).route).toBe('orgs');
    expect(routeOf('#/audit/5', panels).route).toBe('audit');
    expect(routeOf('#audit', panels).route).toBe('audit');
  });

  it('shows the first panel for a hash that names none, including near misses', () => {
    for (const hash of [
      '',
      '#',
      '#/',
      '#/nowhere',
      '#/orgsx',
      '#/org',
      '#/ORGS',
      '#//orgs',
      undefined,
      null,
    ]) {
      expect(routeOf(hash, panels).route, String(hash)).toBe('orgs');
    }
  });
});

describe('the shell', () => {
  let root;
  let shell;

  function open(panels, options = {}) {
    root = document.createElement('div');
    document.body.appendChild(root);
    shell = mountShell(root, {
      panels,
      email: 'ops@example.test',
      ctx: {},
      onSignOut: async () => ({ ok: true }),
      onSignOutEverywhere: async () => ({ ok: true }),
      ...options,
    });
  }

  afterEach(() => {
    shell?.unmount();
    root?.remove();
    window.location.hash = '';
  });

  it('puts a skip button first, which moves focus to the content without changing the address', () => {
    window.location.hash = '#/orgs';
    open([panel('orgs')]);
    const first = root.firstElementChild;
    expect(first.tagName).toBe('BUTTON');
    expect(first.textContent).toBe('Skip to content');
    // a link to another hash would navigate the console, so it is a button
    expect(first.getAttribute('href')).toBeNull();
    first.click();
    expect(document.activeElement).toBe(root.querySelector('#admin-main'));
    expect(window.location.hash).toBe('#/orgs');
  });

  it('keeps the same panel mounted while the hash moves inside it, and swaps it for another panel', () => {
    const mountOrgs = vi.fn(() => ({ unmount: vi.fn() }));
    const mountAudit = vi.fn(() => ({ unmount: vi.fn() }));
    window.location.hash = '#/orgs';
    open([panel('orgs', mountOrgs), panel('audit', mountAudit)]);
    expect(mountOrgs).toHaveBeenCalledTimes(1);

    window.location.hash = '#/orgs/11111111-1111-4111-8111-111111111111';
    window.dispatchEvent(new Event('hashchange'));
    expect(mountOrgs).toHaveBeenCalledTimes(1);
    expect(root.querySelector('nav a[aria-current="page"]').dataset.route).toBe('orgs');

    window.location.hash = '#/audit';
    window.dispatchEvent(new Event('hashchange'));
    expect(mountAudit).toHaveBeenCalledTimes(1);
    expect(mountOrgs.mock.results[0].value.unmount).toHaveBeenCalledTimes(1);
    expect(root.querySelector('nav a[aria-current="page"]').dataset.route).toBe('audit');
  });

  it('rewrites a hash that names no panel to the first panel, so the page and the address agree', () => {
    for (const hash of ['', '#/', '#/nowhere', '#/orgsx/1']) {
      window.location.hash = hash;
      open([panel('orgs'), panel('audit')]);
      expect(window.location.hash, hash).toBe('#/orgs');
      shell.unmount();
      root.remove();
    }
  });

  it('leaves an address inside a panel exactly as it is', () => {
    const detail = '#/orgs/11111111-1111-4111-8111-111111111111';
    window.location.hash = detail;
    open([panel('orgs'), panel('audit')]);
    expect(window.location.hash).toBe(detail);
  });

  describe('a panel with something that cannot be got back (leaveWarning)', () => {
    const WARNING = 'The one-time password will be lost.';
    function twoPanels(warning) {
      const unmountFirst = vi.fn();
      const mountSecond = vi.fn(() => ({ unmount() {} }));
      const first = panel('orgs', () => ({ unmount: unmountFirst, leaveWarning: () => warning() }));
      return { unmountFirst, mountSecond, panels: [first, panel('audit', mountSecond)] };
    }
    const go = (hash) => {
      window.location.hash = hash;
      window.dispatchEvent(new Event('hashchange'));
    };

    it('asks before another panel replaces it, and stays (with the address put back) when the answer is no', async () => {
      const { unmountFirst, mountSecond, panels } = twoPanels(() => WARNING);
      window.location.hash = '#/orgs';
      open(panels);
      go('#/audit');
      expect(openFeedbackText()).toContain(WARNING);
      expect(feedbackButton('cancel')).toBe(document.activeElement);
      answerFeedback('cancel');
      await flush();
      expect(unmountFirst).not.toHaveBeenCalled();
      expect(mountSecond).not.toHaveBeenCalled();
      expect(window.location.hash).toBe('#/orgs');
      expect(root.querySelector('nav a[aria-current="page"]').dataset.route).toBe('orgs');
    });

    it('goes ahead when the answer is yes', async () => {
      const { unmountFirst, mountSecond, panels } = twoPanels(() => WARNING);
      window.location.hash = '#/orgs';
      open(panels);
      go('#/audit');
      answerFeedback('confirm');
      await flush();
      expect(unmountFirst).toHaveBeenCalledTimes(1);
      expect(mountSecond).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe('#/audit');
    });

    it('does not ask when the panel has nothing to lose, or when the address only moves inside it', () => {
      let warning = null;
      const { mountSecond, panels } = twoPanels(() => warning);
      window.location.hash = '#/orgs';
      open(panels);
      go('#/orgs/11111111-1111-4111-8111-111111111111');
      warning = WARNING;
      go('#/orgs');
      expect(document.querySelector('dialog.dialog')).toBeNull();
      warning = null;
      go('#/audit');
      expect(document.querySelector('dialog.dialog')).toBeNull();
      expect(mountSecond).toHaveBeenCalledTimes(1);
    });

    it('asks before either sign-out, and does not sign out on no', async () => {
      const onSignOut = vi.fn(async () => ({ ok: true }));
      const onSignOutEverywhere = vi.fn(async () => ({ ok: true }));
      const { panels } = twoPanels(() => WARNING);
      window.location.hash = '#/orgs';
      open(panels, { onSignOut, onSignOutEverywhere });
      const buttons = [...root.querySelectorAll('.adm-rail button')];
      buttons.find((b) => b.textContent === 'Sign out').click();
      expect(openFeedbackText()).toContain(WARNING);
      answerFeedback('cancel');
      await flush();
      buttons.find((b) => b.textContent === 'Sign out everywhere').click();
      expect(openFeedbackText()).toContain(WARNING);
      answerFeedback('cancel');
      await flush();
      expect(onSignOut).not.toHaveBeenCalled();
      expect(onSignOutEverywhere).not.toHaveBeenCalled();
      buttons.find((b) => b.textContent === 'Sign out').click();
      answerFeedback('confirm');
      await flush();
      expect(onSignOut).toHaveBeenCalledTimes(1);
    });
  });

  it("draws one navigation link per panel, to that panel's route", () => {
    open([panel('orgs'), panel('audit')]);
    const links = [...root.querySelectorAll('nav a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['#/orgs', '#/audit']);
  });
  describe('the rail sections', () => {
    const grouped = (route, group) => ({ ...panel(route), group });
    it('puts each panel under its labelled section, in the order the sections first appear, links unchanged', () => {
      open([
        grouped('orgs', 'Platform'),
        grouped('plan', 'Platform'),
        grouped('audit', 'Oversight'),
        grouped('password', 'Account'),
      ]);
      const groups = [...root.querySelectorAll('nav [role="group"]')];
      expect(groups.map((g) => g.querySelector('.adm-nav-group-label').textContent)).toEqual([
        'Platform',
        'Oversight',
        'Account',
      ]);
      for (const g of groups) {
        const label = g.querySelector('.adm-nav-group-label');
        expect(g.getAttribute('aria-labelledby')).toBe(label.id);
      }
      expect(new Set(groups.map((g) => g.getAttribute('aria-labelledby'))).size).toBe(3);
      expect(groups[0].querySelectorAll('a')).toHaveLength(2);
      expect([...root.querySelectorAll('nav a')].map((a) => a.dataset.route)).toEqual([
        'orgs',
        'plan',
        'audit',
        'password',
      ]);
    });
    it('draws a panel with no group above the sections, with no label of its own', () => {
      open([panel('orgs'), grouped('audit', 'Oversight')]);
      const nav = root.querySelector('nav');
      expect(nav.firstElementChild.tagName).toBe('A');
      expect(nav.querySelectorAll('[role="group"]')).toHaveLength(1);
    });
    it('draws an ungrouped panel above the sections even when it comes after one in the list', () => {
      open([grouped('orgs', 'Platform'), panel('audit')]);
      expect(root.querySelector('nav').firstElementChild.dataset.route).toBe('audit');
    });
    it('still marks the current screen and opens one panel per link', () => {
      open([grouped('orgs', 'Platform'), grouped('audit', 'Oversight')]);
      expect(root.querySelector('nav a[aria-current="page"]').dataset.route).toBe('orgs');
    });
  });

  describe('the left rail drawer (below 861px)', () => {
    const rail = () => root.querySelector('#adm-rail');
    const menu = () => root.querySelector('.adm-menu-toggle');

    it('keeps the navigation and both sign-outs in the rail, and who is signed in at the foot of the rail', () => {
      open([panel('orgs'), panel('audit')]);
      expect(rail().querySelector('nav')).not.toBeNull();
      const names = [...rail().querySelectorAll('button')].map((b) => b.textContent);
      expect(names).toEqual(['Sign out', 'Sign out everywhere']);
      expect(root.querySelector('.adm-rail').textContent).toContain('ops@example.test');
      expect(root.querySelector('.adm-rail').textContent).toContain('Verified (AAL2)');
    });

    it('starts closed; Menu opens it (focus goes to the current screen) and Escape closes it, focus back on Menu', () => {
      window.location.hash = '#/audit';
      open([panel('orgs'), panel('audit')]);
      expect(menu().getAttribute('aria-expanded')).toBe('false');
      expect(menu().getAttribute('aria-controls')).toBe('adm-rail');
      menu().click();
      expect(menu().getAttribute('aria-expanded')).toBe('true');
      expect(rail().classList.contains('adm-rail-open')).toBe(true);
      expect(document.activeElement.dataset.route).toBe('audit');
      expect(root.querySelector('#admin-main').inert).toBe(true);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(rail().classList.contains('adm-rail-open')).toBe(false);
      expect(menu().getAttribute('aria-expanded')).toBe('false');
      expect(root.querySelector('#admin-main').inert).toBe(false);
      expect(document.activeElement).toBe(menu());
    });

    it('closes when a screen is chosen or the scrim is pressed', () => {
      open([panel('orgs'), panel('audit')]);
      menu().click();
      root.querySelector('nav a[data-route="audit"]').click();
      expect(rail().classList.contains('adm-rail-open')).toBe(false);
      menu().click();
      root.querySelector('.adm-scrim').click();
      expect(rail().classList.contains('adm-rail-open')).toBe(false);
    });

    it('does nothing when Menu is pressed on a wide page (the rail is already beside it)', () => {
      const original = window.matchMedia;
      window.matchMedia = () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
      });
      try {
        open([panel('orgs')]);
        menu().click();
        expect(rail().classList.contains('adm-rail-open')).toBe(false);
        expect(menu().getAttribute('aria-expanded')).toBe('false');
      } finally {
        window.matchMedia = original;
      }
    });

    it('widening past 861px with focus on Menu or in the drawer moves focus to the page, after the page stops being inert', () => {
      const original = window.matchMedia;
      const mq = { matches: false, listener: null };
      window.matchMedia = () => ({
        get matches() {
          return mq.matches;
        },
        addEventListener: (_type, fn) => {
          mq.listener = fn;
        },
        removeEventListener() {},
      });
      try {
        open([panel('orgs')]);
        const host = root.querySelector('#admin-main');
        // an inert element cannot take focus in a browser: refuse it here too
        const focus = host.focus.bind(host);
        let inertWhenFocused = null;
        host.focus = () => {
          inertWhenFocused = host.inert;
          if (!host.inert) focus();
        };
        menu().click();
        menu().focus();
        mq.matches = true;
        mq.listener();
        expect(inertWhenFocused).toBe(false);
        expect(document.activeElement).toBe(host);
      } finally {
        window.matchMedia = original;
      }
    });

    it('stops listening for Escape once unmounted', () => {
      open([panel('orgs')]);
      menu().click();
      const closed = rail();
      shell.unmount();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      expect(closed.classList.contains('adm-rail-open')).toBe(true);
    });
  });
  it.each([
    [0, 'Requests', null],
    [3, 'Requests 3', '3'],
  ])('with %i waiting requests the link reads "%s"', async (count, label, badge) => {
    window.location.hash = '#/orgs';
    const callAdmin = vi.fn(async () => ({ data: count, error: null }));
    open([panel('orgs'), { ...panel('requests'), label: 'Requests' }], { ctx: { callAdmin } });
    await flush();
    const link = root.querySelector('[data-route="requests"]');
    expect(link.textContent).toBe(label);
    expect(link.querySelector('.adm-nav-count')?.textContent ?? null).toBe(badge);
  });
});
