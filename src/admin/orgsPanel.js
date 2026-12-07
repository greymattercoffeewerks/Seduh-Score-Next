// The Organisations panel (spec section 5, D2 and D4): the list of every organisation, and one organisation's
// detail with its members and its recent audit entries. Reading is all this file does itself; the two things that
// CHANGE an organisation from here (attach an account, change a role) live in memberActions.js, and the detail is
// drawn again from the database once either is done.
//
// What it shows is exactly what the database function returns and no more (spec D-A4): names, link names,
// dates, member emails and roles, and counts of events. Never an event name, a score, an entry or a person
// who is not a member: the functions do not return them (test 048), and this panel renders only the fields
// named below, so a field added to a function later would not appear here by accident.
//
// Routes inside the panel are `#/orgs` (the list) and `#/orgs/<organisation id>` (the detail). The shell
// routes by the first segment (and rewrites a hash that names no panel to the first panel's own address); this
// panel listens for hash changes itself to move between its two views. Every request goes through
// ctx.callAdmin, so a gate refusal (second factor stale, session ended) sends the whole console back through
// the access check instead of showing up here as an error.
import { pageHead, TENANTS_EYEBROW } from './pageHead.js';
import { el, setBusyDisabled } from '../core/dom.js';
import { describeAdminError } from './adminErrors.js';
import { isGateRefusal, SLOW_MESSAGE } from './gate.js';
import { formatDate, plural } from './format.js';
import { feedbackRegion, setFeedback } from './screenParts.js';
import { UUID } from './ids.js';
import { auditItem } from './auditView.js';
import { roleLabel } from './roles.js';
import { addMemberSection, roleControl } from './memberActions.js';
import { statusMark } from '../core/vocabulary.js';
import { tierLabel } from './planFormat.js';
import {
  PLAN_FILTERS,
  byLastActive,
  filterByPlan,
  lastActiveText,
  orgStatus,
  planCounts,
} from './orgsTable.js';
import { ask as askAdmin, mayTakeFocus as focusAllowed } from './panelRequest.js';
const AUDIT_LIMIT = 20;

// Where in the panel the URL points: the list, one organisation, an id that cannot be one, or another panel.
export function parseOrgsRoute(hash) {
  const parts = String(hash ?? '')
    .replace(/^#\/?/, '')
    .split('/');
  if (parts[0] !== 'orgs') return { view: 'other' };
  if (parts.length === 1 || (parts.length === 2 && parts[1] === '')) return { view: 'list' };
  if (parts.length === 2 && UUID.test(parts[1]))
    return { view: 'detail', id: parts[1].toLowerCase() };
  return { view: 'missing' };
}

// The view a route shows, as a key. `other` (a hash for another panel) reads as the list: the shell rewrites such
// a hash to this panel's own address, and the list is what that address shows.
const viewKey = (route) =>
  route.view === 'detail' ? `detail:${route.id}` : route.view === 'missing' ? 'missing' : 'list';

function heading(text) {
  return el('h1', { text, attrs: { tabindex: '-1', 'data-heading': 'true' } });
}

// Said to a screen reader and never shown: what has just finished loading. The heading is focused before its
// text is known (the detail's is renamed once the organisation arrives), and the loading line is not announced,
// so this is how the arrival of the content is heard.
function announcer() {
  return el('div', { className: 'sr-only', attrs: { role: 'status', 'aria-live': 'polite' } });
}

function link(text, href, className, attrs = {}) {
  return el('a', { className: `${className} tap-target`, text, attrs: { href, ...attrs } });
}

// The arrow is decoration: a screen reader says "Organisations", not "left arrow Organisations".
function backLink() {
  return el('a', { className: 'adm-back tap-target', attrs: { href: '#/orgs' } }, [
    el('span', { text: '←', attrs: { 'aria-hidden': 'true' } }),
    document.createTextNode(' Organisations'),
  ]);
}

function retryButton(onRetry, className = 'btn btn-primary tap-target') {
  const button = el('button', { className, text: 'Retry', attrs: { type: 'button' } });
  let retrying = false;
  button.addEventListener('click', () => {
    if (retrying) return;
    retrying = true;
    setBusyDisabled(button, true);
    onRetry();
  });
  return button;
}

export function mountOrgsPanel(host, ctx) {
  let view = 0; // each render takes a number; an answer for an older view is thrown away
  let disposed = false;
  const isCurrent = (mine) => !disposed && mine === view;
  // Whatever the detail on screen holds that must be told when it goes (a lookup still out).
  let disposeAddMember = () => {};
  // One change at a time on a detail (memberActions.js): a second one is told to wait, not dropped when the first
  // redraws the page. Cleared whenever the detail is left or drawn again.
  let writing = false;
  const writes = {
    begin: () => (writing ? false : (writing = true)),
    end: () => {
      writing = false;
    },
  };
  const leaveDetail = () => {
    disposeAddMember();
    disposeAddMember = () => {};
    writing = false;
  };

  const ask = (name, args) => askAdmin(ctx, name, args);

  const messageFor = (error) => (error?.timedOut ? SLOW_MESSAGE : describeAdminError(error));

  // A refusal that means the gate is closed: the console is re-checking access and will replace the panel. Draw
  // nothing of the data meanwhile, not even what had already arrived.
  function stepAside() {
    host.replaceChildren();
  }

  const mayTakeFocus = () => focusAllowed(host);

  // A failed load: the message, and a Retry that asks again (not offered when the organisation is gone). The
  // retried view takes focus back to its heading, because the button that had it is replaced.
  // `done`, when given, is a change that WAS made and whose page then failed to draw: the failure must not say
  // nothing changed, and Retry draws the page again with the same notice.
  function showFailure(container, feedback, error, retry, done = null) {
    const message = done
      ? `${done} The page could not be loaded again, so it may not show it yet. Retry to see it.`
      : messageFor(error);
    setFeedback(feedback, message, 'error', { focus: mayTakeFocus() });
    if (error?.hint === 'org_not_found' || !retry) return;
    container.appendChild(retryButton(() => retry({ focusHeading: true })));
  }

  // ---- the list ----

  function orgCard(org, extra = {}) {
    const slugId = `adm-org-slug-${org.org_id}`;
    return el('li', { className: 'card adm-org' }, [
      // The link name is its description: two organisations may share a name, only the link name is unique.
      link(String(org.name ?? ''), `#/orgs/${org.org_id}`, 'adm-org-name', {
        'aria-describedby': slugId,
      }),
      el('p', { className: 'adm-org-slug', text: 'Link name: ', id: slugId }, [
        el('code', { text: String(org.slug ?? '') }),
      ]),
      ...(extra.status
        ? [
            el('p', { className: 'adm-org-state' }, [
              ...(extra.tier
                ? [el('span', { className: 'adm-role', text: tierLabel(extra.tier) })]
                : []),
              statusMark(extra.status.state, extra.status.label, { light: true }),
              el('span', { className: 'adm-muted', text: `Last active: ${extra.lastActive}` }),
            ]),
          ]
        : []),
      el('p', {
        className: 'adm-muted',
        text: `${plural(org.member_count, 'member')} · ${plural(org.event_count, 'event')} · last event ${formatDate(org.last_event_date)} · created ${formatDate(org.created_at)}`,
      }),
    ]);
  }

  async function showList({ focusHeading = false } = {}) {
    leaveDetail();
    const mine = ++view;
    const title = heading('Organisations');
    const feedback = feedbackRegion();
    const status = announcer();
    const body = el('div', { className: 'adm-panel-body' });
    host.replaceChildren(
      pageHead(TENANTS_EYEBROW, title, [
        link('New organisation', '#/new-org', 'btn btn-primary'),
      ]),
      feedback,
      status,
      body,
    );
    if (focusHeading) title.focus();
    body.appendChild(el('p', { className: 'adm-muted', text: 'Loading organisations…' }));

    // The list is what matters; the plan, the activity and the windows-ending reads only add to it, so one that fails
    // leaves its column out and does not hide the organisations.
    const [{ data, error }, plans, activity, attention] = await Promise.all([
      ask('admin_list_orgs'),
      ask('admin_plan_orgs'),
      ask('admin_org_activity'),
      ask('admin_attention_list'),
    ]);
    if (!isCurrent(mine)) return;
    if (!error && [plans, activity, attention].some((r) => r.error && isGateRefusal(r.error)))
      return stepAside();
    body.replaceChildren();
    if (error) {
      if (isGateRefusal(error)) return stepAside();
      showFailure(body, feedback, error, showList);
      return;
    }
    try {
      const rows = Array.isArray(data) ? data : [];
      if (rows.length === 0) {
        body.appendChild(el('p', { text: 'There are no organisations yet.' }));
        status.textContent = 'There are no organisations yet.';
        return;
      }
      const tierById = new Map();
      if (!plans.error && Array.isArray(plans.data))
        for (const p of plans.data) tierById.set(p.org_id, p.tier);
      const actById = new Map();
      if (!activity.error && Array.isArray(activity.data))
        for (const a of activity.data) actById.set(a.org_id, a);
      const ending = new Set();
      if (!attention.error && Array.isArray(attention.data))
        for (const item of attention.data)
          if (item?.kind === 'window_ending' && typeof item.org_id === 'string')
            ending.add(item.org_id);
      const haveExtras = actById.size > 0;
      const now = Date.now();
      const extraOf = (org) =>
        haveExtras
          ? {
              tier: tierById.get(org.org_id),
              lastActive: lastActiveText(actById.get(org.org_id)?.last_active_at, now),
              status: orgStatus(
                {
                  createdAt: org.created_at,
                  eventCount: org.event_count,
                  activity: actById.get(org.org_id),
                  windowEnding: ending.has(org.org_id),
                },
                now,
              ),
            }
          : {};
      const ordered = haveExtras ? byLastActive(rows, (o) => actById.get(o.org_id)) : rows;
      const tierOf = (o) => tierById.get(o.org_id);
      const list = el('ul', { className: 'adm-org-list', attrs: { role: 'list' } });
      const count = el('p', { className: 'adm-muted', attrs: { role: 'status' } });
      let filter = 'all';
      const draw = () => {
        const shown = filterByPlan(ordered, filter, tierOf);
        list.replaceChildren(...shown.map((o) => orgCard(o, extraOf(o))));
        count.textContent =
          filter === 'all'
            ? plural(rows.length, 'organisation')
            : `${shown.length} of ${plural(rows.length, 'organisation')}`;
      };
      const parts = [count];
      if (tierById.size > 0) {
        const counts = planCounts(rows, tierOf);
        const buttons = PLAN_FILTERS.map(({ id, label }) => {
          const b = el('button', {
            className: 'btn btn-outline tap-target',
            text: `${label} ${counts[id]}`,
            attrs: { type: 'button', 'aria-pressed': String(id === filter) },
          });
          b.addEventListener('click', () => {
            filter = id;
            for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
            draw();
          });
          return b;
        });
        parts.unshift(
          el(
            'div',
            {
              className: 'adm-filter',
              attrs: { role: 'group', 'aria-label': 'Show organisations by plan' },
            },
            buttons,
          ),
        );
      }
      draw();
      body.append(...parts, list);
      status.textContent = `${plural(rows.length, 'organisation')} loaded.`;
    } catch {
      // a row that is not what the function documents: say so rather than leave the page blank
      body.replaceChildren();
      showFailure(body, feedback, {}, showList);
    }
  }

  // ---- one organisation ----

  // `reload(notice)` draws the detail again from the database with a one-line confirmation: the new member or the
  // new role is whatever the database now says, not what this page believes it asked for.
  function memberItem(member, orgId, reload) {
    return el('li', { className: 'adm-member' }, [
      el('span', { className: 'adm-member-email', text: String(member.email ?? '') }),
      el('span', { className: 'adm-role', text: roleLabel(member.role) }),
      el('span', { className: 'adm-muted', text: `joined ${formatDate(member.joined_at)}` }),
      roleControl({
        ctx,
        orgId,
        member,
        mayTakeFocus,
        onGateRefused: stepAside,
        writes,
        onChanged: ({ email, to }) => reload(`${email} is now ${roleLabel(to)}.`),
      }),
    ]);
  }

  function fact(label, value) {
    return el('div', { className: 'adm-fact' }, [
      el('dt', { text: label }),
      el('dd', { text: value }),
    ]);
  }

  // The recent changes, in their own region: they load, fail and retry on their own, so a slow or failing change
  // log never holds the organisation back. `pending` is the request already on its way (the first time).
  async function loadChanges(mine, region, id, pending) {
    region.replaceChildren(el('p', { className: 'adm-muted', text: 'Loading recent changes…' }));
    const audit = await (pending ??
      ask('admin_list_audit', { p_limit: AUDIT_LIMIT, p_org_id: id }));
    if (!isCurrent(mine)) return;
    region.replaceChildren();
    // Said, and Retry taken to: a failure of this part must be heard, and nothing else announces it.
    const failed = (message) => {
      const retry = retryButton(() => loadChanges(mine, region, id), 'btn btn-outline tap-target');
      region.append(
        el('p', { className: 'adm-muted', text: `Recent changes could not be loaded. ${message}` }),
        retry,
      );
      if (mayTakeFocus()) retry.focus();
    };
    if (audit.error) {
      if (isGateRefusal(audit.error)) return stepAside();
      failed(messageFor(audit.error));
      return;
    }
    const rows = Array.isArray(audit.data) ? audit.data : [];
    if (rows.length === 0) {
      region.appendChild(
        el('p', {
          className: 'adm-muted',
          text: 'No changes have been made here through the console yet.',
        }),
      );
      return;
    }
    let items;
    try {
      items = rows.map((entry) => auditItem(entry));
    } catch {
      // a row that is not what the function documents: draw none of them rather than half
      failed(describeAdminError({}));
      return;
    }
    region.appendChild(el('ol', { className: 'adm-audit', attrs: { role: 'list' } }, items));
    // Said when the list is cut: at exactly the limit the operator cannot otherwise tell.
    if (rows.length >= AUDIT_LIMIT) {
      region.appendChild(
        el('p', { className: 'adm-muted', text: `Showing the latest ${AUDIT_LIMIT} changes.` }),
      );
    }
  }

  async function showDetail(id, { focusHeading = false, notice = null } = {}) {
    leaveDetail();
    const mine = ++view;
    const title = heading('Organisation');
    const feedback = feedbackRegion();
    const status = announcer();
    const body = el('div', { className: 'adm-panel-body' });
    const planLink = link('Change plan', `#/plan/${id}`, 'btn btn-outline');
    host.replaceChildren(
      backLink(),
      pageHead(TENANTS_EYEBROW, title, [planLink]),
      feedback,
      status,
      body,
    );
    // After a change the heading is focused once the page is drawn again (not while it still says "Organisation"),
    // so what is read is the organisation's name and the notice, once.
    if (focusHeading && !notice) title.focus();
    body.appendChild(el('p', { className: 'adm-muted', text: 'Loading the organisation…' }));

    // Both requests go out together. The organisation is drawn as soon as ITS answer arrives; the changes follow
    // when theirs does (and may fail on their own).
    const detailRequest = ask('admin_org_detail', { p_org_id: id });
    const auditRequest = ask('admin_list_audit', { p_limit: AUDIT_LIMIT, p_org_id: id });
    const detail = await detailRequest;
    if (!isCurrent(mine)) return;
    body.replaceChildren();
    if (detail.error) {
      if (isGateRefusal(detail.error)) return stepAside();
      // no plan link for an organisation that could not be read (or does not exist)
      planLink.remove();
      showFailure(
        body,
        feedback,
        detail.error,
        (options) => showDetail(id, { ...options, notice }),
        notice,
      );
      return;
    }
    const changes = el('div', { className: 'adm-changes' });
    const reload = (message) => showDetail(id, { focusHeading: true, notice: message });
    const addMember = addMemberSection({
      ctx,
      orgId: id,
      mayTakeFocus,
      onGateRefused: stepAside,
      writes,
      onAdded: ({ email, role }) => reload(`${email} was added as ${roleLabel(role)}.`),
    });
    disposeAddMember = addMember.dispose;
    try {
      const org = detail.data?.org ?? {};
      const members = Array.isArray(detail.data?.members) ? detail.data.members : [];
      title.textContent = String(org.name ?? 'Organisation');
      body.append(
        el('dl', { className: 'adm-facts' }, [
          fact('Link name', String(org.slug ?? '')),
          fact('Created', formatDate(org.created_at)),
          fact('Events', plural(detail.data?.event_count, 'event')),
          fact('Last event', formatDate(detail.data?.last_event_date)),
        ]),
        el('section', { className: 'adm-section' }, [
          el('h2', { text: `Members (${members.length})` }),
          members.length === 0
            ? el('p', { className: 'adm-muted', text: 'This organisation has no members.' })
            : el(
                'ul',
                { className: 'adm-members', attrs: { role: 'list' } },
                members.map((member) => memberItem(member, id, reload)),
              ),
        ]),
        addMember.node,
        el('section', { className: 'adm-section' }, [
          el('h2', { text: 'Recent changes' }),
          changes,
        ]),
        el('p', {
          className: 'adm-muted',
          text: 'You can attach people to this organisation. You cannot open its events or scores.',
        }),
      );
      // After a change the notice is what is said; "<name> loaded." on top of it would say the same thing twice.
      if (notice) {
        setFeedback(feedback, notice, 'success', { focus: false });
        title.focus();
      } else {
        status.textContent = `${title.textContent} loaded.`;
      }
    } catch {
      body.replaceChildren();
      title.textContent = 'Organisation';
      showFailure(body, feedback, {}, (options) => showDetail(id, { ...options, notice }), notice);
      return;
    }
    await loadChanges(mine, changes, id, auditRequest);
  }

  function showMissing() {
    leaveDetail();
    view += 1;
    // Static text, not a live region: focus is on the heading, so it is read next.
    host.replaceChildren(
      backLink(),
      heading('Organisation not found'),
      el('p', {
        className: 'screen-feedback',
        text: describeAdminError({ hint: 'org_not_found' }),
        attrs: { 'data-tone': 'error' },
      }),
    );
  }

  // ---- routing inside the panel ----

  // What is on screen, as a key. A hash change that names the view already shown (the event can arrive for a hash
  // set just before this panel mounted, since a browser queues it as a task) neither refetches nor redraws it;
  // only a different view does. Retry redraws directly and does not go through here.
  let shown = null;

  function render() {
    const route = parseOrgsRoute(window.location.hash);
    shown = viewKey(route);
    if (route.view === 'detail') showDetail(route.id);
    else if (route.view === 'missing') showMissing();
    else showList();
  }

  function onHashChange() {
    const route = parseOrgsRoute(window.location.hash);
    // a hash for another panel: the shell is about to swap this panel out, so do nothing meanwhile
    if (route.view === 'other') return;
    if (viewKey(route) === shown) return;
    render();
    host.querySelector('[data-heading]')?.focus();
  }

  window.addEventListener('hashchange', onHashChange);
  render();

  return {
    unmount() {
      disposed = true;
      leaveDetail();
      window.removeEventListener('hashchange', onHashChange);
      // (the shell clears the host before the next panel, but a write still in flight must not draw here)
      host.replaceChildren();
    },
  };
}
