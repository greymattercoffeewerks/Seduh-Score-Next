// Admins and access (Admin World W6, route #/admins; spec WORLD-CONSOLE-SPEC-DRAFT.md 7.7, local only). READ ONLY.
//
// Two parts. "Platform admins" draws what admin_list_admins returns (migration 20261212110000, pgTAP 104): the email, "You"
// for the caller, when the authenticator was enrolled, and whether the login is active. Adding or removing an admin is owner
// SQL (docs/runbooks/admin-console.md); there is nothing here to press but Retry. "Every admin action needs all four" restates
// the database gate (app.require_platform_admin): this panel is only drawn while the console's gate answer is `ready`, so the
// three server checks read Pass, and the TOTP check shows the minutes left from the token the browser already holds (the same
// reading as the ring in the top bar; the database still decides). Nothing typed, no id, no factor id, no session is drawn.
import { el, setBusyDisabled } from '../core/dom.js';
import { statusMark } from '../core/vocabulary.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatDate, plural } from './format.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { ask as askAdmin, mayTakeFocus as focusAllowed } from './panelRequest.js';
import { pageHead } from './pageHead.js';
import { totpStartMs, windowState } from './mfaClock.js';

export const READ_FAILED = 'The list of admins could not be read. Try again.';
export const NOTICE =
  'No "sign in as". This console sees names, members, counts and dates, never a score.';

// One admin from the answer, or null when it is not what the function documents (then nothing is drawn, never half).
export function readAdmin(row) {
  if (!row || typeof row !== 'object') return null;
  const { email, is_caller: isCaller, factor_enrolled_at: enrolled, login_active: active } = row;
  if (typeof email !== 'string' || typeof isCaller !== 'boolean' || typeof active !== 'boolean')
    return null;
  if (enrolled !== null && (typeof enrolled !== 'string' || Number.isNaN(Date.parse(enrolled))))
    return null;
  return { email, isCaller, enrolled, active };
}

// The state of one admin, first that applies: a login that is off, then one with no authenticator, else ready.
export function adminState(admin) {
  if (!admin.active) return { state: 'offline', label: 'Login disabled' };
  if (!admin.enrolled) return { state: 'failed', label: 'No authenticator' };
  return { state: 'live', label: 'aal2 · active' };
}

export function initials(email) {
  const name = String(email).split('@')[0];
  const parts = name.split(/[._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return letters.toUpperCase();
}

export function mountAdminsPanel(host, ctx) {
  let disposed = false;
  const title = el('h1', {
    text: 'Admins and access',
    attrs: { tabindex: '-1', 'data-heading': 'true' },
  });
  const feedback = feedbackRegion();
  const status = el('div', {
    className: 'sr-only',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const list = el('div', { className: 'adm-panel-body' });
  const checks = el('ul', { className: 'adm-checks', attrs: { role: 'list' } });
  host.replaceChildren(
    pageHead("The gate is the database's", title),
    feedback,
    status,
    el('section', { className: 'adm-section' }, [
      el('h2', { text: 'Platform admins' }),
      el('p', { className: 'adm-muted', text: 'Added by owner SQL only.' }),
      list,
    ]),
    el('section', { className: 'adm-section' }, [
      el('h2', { text: 'Every admin action needs all four' }),
      checks,
      el('p', { className: 'adm-muted', text: NOTICE }),
    ]),
  );

  const mayTakeFocus = () => focusAllowed(host);

  function check(label, mark) {
    return el('li', { className: 'adm-gate-check' }, [el('span', { text: label }), mark]);
  }

  async function drawChecks() {
    let minutes = null;
    let warn = false;
    try {
      const { data } = (await ctx.client?.auth?.getSession?.()) ?? {};
      const start = totpStartMs(data?.session?.access_token ?? null);
      if (start !== null) {
        const state = windowState(start, Date.now());
        minutes = state.minutes;
        warn = state.warn || state.over;
      }
    } catch {
      minutes = null;
    }
    if (disposed) return;
    const pass = () => statusMark('done', 'Pass', { light: true });
    checks.replaceChildren(
      check('Row in platform admins, login active', pass()),
      check('aal2 token', pass()),
      check('Live aal2 session', pass()),
      check(
        'TOTP within 60 minutes',
        minutes === null
          ? statusMark('attention', 'Unknown', { light: true })
          : statusMark(warn ? 'attention' : 'done', `${plural(minutes, 'minute')} left`, {
              light: true,
            }),
      ),
    );
  }

  function adminItem(admin) {
    const { state, label } = adminState(admin);
    const sub = admin.enrolled
      ? `Authenticator enrolled ${formatDate(admin.enrolled)}`
      : 'No authenticator enrolled';
    return el('li', { className: 'card adm-admin' }, [
      el('span', {
        className: 'adm-initials',
        text: initials(admin.email),
        attrs: { 'aria-hidden': 'true' },
      }),
      el('div', { className: 'adm-admin-who' }, [
        el('p', { className: 'adm-admin-email' }, [
          document.createTextNode(admin.email),
          ...(admin.isCaller ? [el('span', { className: 'adm-role', text: 'You' })] : []),
        ]),
        el('p', { className: 'adm-muted', text: sub }),
      ]),
      statusMark(state, label, { light: true }),
    ]);
  }

  async function load({ asked = false } = {}) {
    setFeedback(feedback, '');
    list.replaceChildren(el('p', { className: 'adm-muted', text: 'Loading admins…' }));
    const { data, error } = await askAdmin(ctx, 'admin_list_admins');
    if (disposed) return;
    list.replaceChildren();
    let admins = null;
    if (!error && Array.isArray(data)) {
      admins = data.map(readAdmin);
      if (admins.some((a) => a === null)) admins = null;
    }
    if (error && isGateRefusal(error)) return host.replaceChildren();
    if (admins === null) {
      const message = error
        ? error.timedOut
          ? SLOW_MESSAGE
          : describeAdminError(error)
        : READ_FAILED;
      setFeedback(feedback, message, 'error', { focus: false });
      const retry = el('button', {
        className: 'btn btn-primary tap-target',
        text: 'Retry',
        attrs: { type: 'button' },
      });
      retry.addEventListener('click', () => {
        setBusyDisabled(retry, true);
        load({ asked: true });
      });
      list.append(retry);
      if (asked || mayTakeFocus()) retry.focus();
      return;
    }
    list.append(
      el('ul', { className: 'adm-admins', attrs: { role: 'list' } }, admins.map(adminItem)),
    );
    status.textContent = `${plural(admins.length, 'admin')} loaded.`;
    // the Retry that was pressed is gone: put the keyboard on what arrived
    if (asked) {
      const first = list.querySelector('li');
      if (first) {
        first.setAttribute('tabindex', '-1');
        first.focus();
      }
    }
  }

  drawChecks();
  // counted down like the ring in the top bar (a minute is the finest the words show)
  const timer = setInterval(drawChecks, 30000);
  load();

  return {
    unmount() {
      disposed = true;
      clearInterval(timer);
      host.replaceChildren();
    },
  };
}
