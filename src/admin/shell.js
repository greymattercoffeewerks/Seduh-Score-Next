import { ask } from './panelRequest.js';
// The console frame once the gate says `ready`: a left rail (the brand, the navigation drawn from the panel
// registry, Sign out and Sign out everywhere), a top bar (who, "Verified (AAL2)", the Menu button) and the host the
// current panel mounts into. From 861px the rail is beside the page; below it the same rail is a drawer from the
// left, opened by Menu, closed by Escape, a tap on the scrim or choosing a screen. Panel routes live in the URL
// hash (`#/orgs`, `#/orgs/<id>`), one panel at a time.
import { el, brandLockup, setBusyDisabled } from '../core/dom.js';
import { confirmDialog } from '../core/feedback.js';
import { statusMark } from '../core/vocabulary.js';
import { mountMfaRing } from './mfaRing.js';
import { environmentTag } from './environmentTag.js';
import { themeButton } from './themeButton.js';
import { mountSearch } from './search.js';
import { feedbackRegion, setFeedback, SIGN_OUT_FAILED } from './screenParts.js';

// The panel a hash names: by its FIRST segment, so `#/orgs/<id>` is still the `orgs` panel (which then reads the
// rest itself). Anything that names no panel is the first one.
export function firstSegment(hash) {
  return String(hash ?? '')
    .replace(/^#\/?/, '')
    .split('/')[0];
}

export function routeOf(hash, panels) {
  const wanted = firstSegment(hash);
  return panels.find((panel) => panel.route === wanted) ?? panels[0];
}

export function mountShell(root, { panels, email, ctx, onSignOut, onSignOutEverywhere }) {
  const feedback = feedbackRegion('adm-header-feedback');
  const nav = el('nav', { className: 'adm-nav', attrs: { 'aria-label': 'Admin console' } });
  const WIDE_QUERY = '(min-width: 861px)';
  const host = el('main', { className: 'adm-main', attrs: { id: 'admin-main', tabindex: '-1' } });

  // A panel may hold something that exists only on its screen (a one-time password): it says so through
  // `leaveWarning()` on the handle `mount` returned, and the shell asks before anything that would unmount it.
  // `beforeunload` covers closing or reloading the page; it does not fire for a hash change or a sign-out.
  let mounted = null;
  let mountedPanel = null;
  let shownHash = window.location.hash;
  // What is lost cannot be got back, so it is the native dialog (core/feedback.js), with focus on Cancel.
  let asking = false;
  async function confirmLeave() {
    const warning = mounted?.leaveWarning?.();
    if (!warning) return true;
    asking = true;
    try {
      return await confirmDialog({
        title: 'Leave this screen?',
        body: warning,
        confirmLabel: 'Leave',
      });
    } finally {
      asking = false;
    }
  }

  // One flag for the whole header: while either sign-out is in flight the other is out too (two overlapping
  // sign-outs could each report on a feedback region the first one's success has already removed).
  const signOutButtons = [];
  let busy = false;
  function signOutButton(label, handler) {
    const button = el('button', {
      className: 'btn btn-outline tap-target',
      text: label,
      attrs: { type: 'button' },
    });
    button.addEventListener('click', async () => {
      if (busy) return;
      // Taken BEFORE the question, which is asynchronous now: a second click while the dialog is up, or in the
      // microtask before it, must not start a second sign-out.
      busy = true;
      if (!(await confirmLeave())) {
        busy = false;
        // A Back press while the dialog was up was ignored (showPanel waits for it): put the address back.
        if (window.location.hash !== shownHash) window.location.replace(shownHash);
        return;
      }
      for (const other of signOutButtons) setBusyDisabled(other, true);
      setFeedback(feedback, '');
      const result = await handler();
      // A successful sign-out replaces this whole console; only a failure comes back here.
      if (!result?.ok) {
        busy = false;
        for (const other of signOutButtons) setBusyDisabled(other, false);
        // The message lives in the rail: show the rail, or a drawer closed meanwhile would hide it. (Beside the page there is
        // no drawer: opening one would only dim and lock the page.)
        if (!wide?.matches) setDrawer(true);
        setFeedback(feedback, SIGN_OUT_FAILED, 'error');
      }
    });
    signOutButtons.push(button);
    return button;
  }

  // The drawer (below 861px). Closed, it is out of the tab order and the accessibility tree (`visibility`, see
  // admin.css), so a keyboard or screen-reader user never lands in a menu they cannot see.
  const toggle = el('button', {
    className: 'btn btn-outline tap-target adm-menu-toggle',
    text: 'Menu',
    attrs: { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'adm-rail' },
  });

  const rail = el('aside', { className: 'adm-rail', attrs: { id: 'adm-rail' } }, [
    el('div', { className: 'adm-brand' }, [
      brandLockup({ name: 'Seduh Score' }),
      el('span', { className: 'adm-brand-tag', text: 'Admin' }),
    ]),
    nav,
    el('div', { className: 'adm-rail-foot' }, [
      el('div', { className: 'adm-who' }, [
        el('span', { className: 'adm-who-email', text: email }),
        statusMark('done', 'Verified (AAL2)', { className: 'adm-badge' }),
      ]),
      el('div', { className: 'adm-actions' }, [
        signOutButton('Sign out', () => onSignOut()),
        signOutButton('Sign out everywhere', () => onSignOutEverywhere()),
      ]),
      feedback,
    ]),
  ]);
  const scrim = el('div', { className: 'adm-scrim', attrs: { 'aria-hidden': 'true' } });

  // The ring needs the session's token and the search needs admin calls: a shell mounted without them (a test of
  // the frame alone) simply has neither.
  const ring = ctx?.client?.auth?.getSession
    ? mountMfaRing({ client: ctx.client, onExpired: () => ctx.onGateRefused?.() })
    : null;
  const search = ctx?.callAdmin ? mountSearch({ ctx }) : null;

  const header = el('header', { className: 'adm-bar' }, [
    ...(search ? [search.node] : []),
    el('div', { className: 'adm-bar-tools' }, [
      ...(ring ? [ring.node] : []),
      environmentTag(),
      themeButton(),
      toggle,
    ]),
  ]);

  const wide = window.matchMedia?.(WIDE_QUERY);
  function setDrawer(open, { restoreFocus = false } = {}) {
    rail.classList.toggle('adm-rail-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    // The page behind the scrim is not reachable by keyboard or screen reader while the drawer is open.
    host.inert = open;
    if (open) {
      (nav.querySelector('a[aria-current="page"]') ?? nav.querySelector('a'))?.focus();
    } else if (restoreFocus) {
      toggle.focus();
    }
  }
  const drawerOpen = () => rail.classList.contains('adm-rail-open');
  toggle.addEventListener('click', () => {
    // From 861px the rail is beside the page and there is no drawer: opening one would only dim and lock the page.
    if (wide?.matches) return;
    setDrawer(!drawerOpen(), { restoreFocus: true });
  });
  scrim.addEventListener('click', () => setDrawer(false, { restoreFocus: true }));
  function onKeydown(event) {
    if (event.key === 'Escape' && drawerOpen() && !asking) setDrawer(false, { restoreFocus: true });
  }
  // A wide window has the rail beside the page: forget the drawer, so narrowing again starts closed.
  function onWidth() {
    if (!wide?.matches) return;
    // The Menu button (or the drawer) the focus is on is about to go: keep it on the page, not on <body>. The page is
    // inert while the drawer is open, and an inert element cannot take focus, so close the drawer FIRST.
    const lose = rail.contains(document.activeElement) || document.activeElement === toggle;
    setDrawer(false);
    if (lose) host.focus();
  }
  document.addEventListener('keydown', onKeydown);
  wide?.addEventListener?.('change', onWidth);

  // A keyboard user reaches the page's content without tabbing through the header and the navigation each time. A
  // button, not a link to #admin-main: this page routes by the URL hash, and a link to another hash would navigate.
  const skip = el('button', {
    className: 'adm-skip',
    text: 'Skip to content',
    attrs: { type: 'button' },
  });
  skip.addEventListener('click', () => host.focus());

  const content = el('div', { className: 'adm-content' }, [header, host]);
  root.append(skip, el('div', { className: 'adm-frame' }, [rail, scrim, content]));

  function showPanel() {
    if (asking) return;
    const panel = routeOf(window.location.hash, panels);
    // Going to another panel with something on screen that cannot be got back: ask, and put the address back if the
    // answer is no (the replacement fires hashchange again, which lands here with the panel that is still mounted).
    if (panel !== mountedPanel && mountedPanel && mounted?.leaveWarning?.()) {
      confirmLeave().then((ok) => {
        if (ok) applyPanel();
        else window.location.replace(shownHash);
      });
      return;
    }
    applyPanel();
  }

  function applyPanel() {
    const panel = routeOf(window.location.hash, panels);
    // A hash that names no panel (empty after the Back button, or typed by hand) shows the first panel by fallback.
    // Say so in the address, so the page and the URL agree: the replacement fires hashchange again, which a panel
    // that keeps views of its own (orgsPanel.js) answers by showing the view that address means.
    if (firstSegment(window.location.hash) !== panel.route)
      window.location.replace(`#/${panel.route}`);
    shownHash = window.location.hash;
    if (panel === mountedPanel) return;
    mounted?.unmount?.();
    mountedPanel = panel;
    host.replaceChildren();
    const requests = nav.querySelector('[data-route="requests"]');
    if (requests && ctx?.callAdmin) {
      const showPending = (count) => {
        if (!Number.isInteger(count)) return;
        // no badge at zero: there is nothing to look at
        requests.replaceChildren(
          'Requests',
          ...(count > 0
            ? [' ', el('span', { className: 'adm-nav-count', text: String(count) })]
            : []),
        );
      };
      const pending = () =>
        ask(ctx, 'admin_signup_requests_list', { p_status: 'count' }).then(({ data }) => {
          if (panel === mountedPanel) showPending(data);
          return data;
        });
      if (!['overview', 'requests'].includes(panel.route)) pending();
      mounted = panel.mount(host, { ...ctx, showPending, pending });
    } else mounted = panel.mount(host, ctx);
    for (const link of nav.querySelectorAll('a')) {
      if (link.dataset.route === panel.route) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    host.querySelector('[data-heading]')?.focus();
  }

  // Sections: a panel names its `group` ("Platform", "Oversight", "Account"); groups appear in the order their first panel
  // does, and a panel with no group is drawn above the sections with no label. Every group is a labelled `role="group"`,
  // so a screen reader says which section a link is in; the links are the same `a.adm-nav-link` as before.
  const link = (panel) =>
    el('a', {
      className: 'adm-nav-link tap-target',
      text: panel.label,
      attrs: { href: `#/${panel.route}`, 'data-route': panel.route },
    });
  const sections = new Map();
  for (const panel of panels) {
    const name = typeof panel.group === 'string' && panel.group ? panel.group : '';
    if (!sections.has(name)) sections.set(name, []);
    sections.get(name).push(panel);
  }
  nav.append(...(sections.get('') ?? []).map(link));
  let groupNumber = 0;
  for (const [name, members] of sections) {
    if (!name) continue;
    groupNumber += 1;
    const labelId = `adm-nav-group-${groupNumber}`;
    nav.appendChild(
      el(
        'div',
        { className: 'adm-nav-group', attrs: { role: 'group', 'aria-labelledby': labelId } },
        [
          el('p', { className: 'adm-nav-group-label', id: labelId, text: name }),
          ...members.map(link),
        ],
      ),
    );
  }

  // Choosing a screen closes the drawer. The hash change that follows asks first when the panel on show holds
  // something that cannot be got back, so the drawer closes either way: the question is a dialog over the page.
  nav.addEventListener('click', (event) => {
    if (!event.target.closest?.('a')) return;
    setDrawer(false);
    // The link for the screen already showing changes no hash, so nothing else moves focus off the hidden drawer.
    if (event.target.closest('a').dataset.route === mountedPanel?.route) host.focus();
  });

  window.addEventListener('hashchange', showPanel);
  showPanel();

  return {
    unmount() {
      window.removeEventListener('hashchange', showPanel);
      document.removeEventListener('keydown', onKeydown);
      ring?.destroy();
      search?.destroy();
      wide?.removeEventListener?.('change', onWidth);
      mounted?.unmount?.();
    },
  };
}
