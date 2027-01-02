import { el, setBusyDisabled } from '../core/dom.js';
import { ask } from './panelRequest.js';
import { describeAdminError } from './adminErrors.js';

export function mountRequestsPanel(host, ctx) {
  const status = el('p', { attrs: { role: 'status', tabindex: -1 } });
  const list = el('div', { className: 'adm-section' });
  // Organisations that joined without waiting (or were held by a name check), and the switch that lets them.
  const joined = el('div', { className: 'adm-section' });
  const refresh = el('button', { className: 'btn btn-outline tap-target', text: 'Refresh' });
  const root = el('section', { className: 'adm-section' }, [
    el('h1', { text: 'Requests', attrs: { tabindex: '-1', 'data-heading': 'true' } }),
    refresh,
    status,
    joined,
    list,
  ]);
  host.append(root);
  let gone = false;
  async function loadJoined() {
    const { data } = await ask(ctx, 'admin_signup_recent');
    if (gone) return;
    joined.replaceChildren();
    if (!data || !Array.isArray(data.rows)) {
      joined.append(
        el('p', {
          attrs: { role: 'status' },
          text: 'Could not load instant sign-ups, so the switch state is unknown. Try Refresh.',
        }),
      );
      return;
    }
    const pause = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Pause instant sign-up',
    });
    const note = el('p', { attrs: { role: 'status', tabindex: -1 } });
    joined.append(
      el('h2', { text: 'Joined instantly' }),
      el('p', {
        text:
          (data.instant ? 'Instant sign-up is on' : 'Instant sign-up is off') +
          ' · ' +
          data.used_24h +
          ' of ' +
          data.daily_cap +
          ' used in the last 24 hours',
      }),
    );
    if (data.instant) joined.append(pause);
    joined.append(note);
    pause.onclick = async () => {
      if (pause.getAttribute('aria-busy')) return;
      setBusyDisabled(pause, true);
      note.textContent = 'Pausing…';
      const { error } = await ask(ctx, 'admin_signup_pause');
      if (gone) return;
      if (error) {
        note.textContent = describeAdminError(error);
        setBusyDisabled(pause, false);
      } else {
        await loadJoined();
        status.textContent = 'Instant sign-up is paused.';
        status.focus();
      }
    };
    if (!data.rows.length) joined.append(el('p', { text: 'Nobody yet.' }));
    for (const r of data.rows)
      joined.append(
        el('p', {
          className: 'adm-member-email',
          text:
            r.org_name +
            ' · ' +
            r.slug_wanted +
            ' · ' +
            r.contact_email +
            ' · ' +
            (r.auto_approved ? 'joined at once' : 'held: ' + (r.review_flag ?? 'review')) +
            ' · ' +
            r.status,
        }),
      );
  }
  async function load(message = '') {
    refresh.disabled = true;
    list.replaceChildren();
    loadJoined();
    status.textContent = message || 'Loading requests…';
    const { data, error } = await ask(ctx, 'admin_signup_requests_list', { p_status: null });
    if (gone) return;
    refresh.disabled = false;
    if (error || !Array.isArray(data)) {
      status.textContent = 'Could not load requests. Try Refresh.';
      return;
    }
    status.textContent = message || (data.length ? '' : 'No requests yet.');
    ctx.showPending?.(data.filter((r) => r.status === 'pending').length);
    for (const row of data) list.append(detail(row));
  }
  function detail(r) {
    const age = Math.max(0, Math.floor((Date.now() - Date.parse(r.created_at)) / 86400000));
    const card = el('details', { className: 'card adm-section' }, [
      el('summary', {
        className: 'tap-target adm-member-email',
        text: r.org_name + ' · ' + r.status + ' · ' + (age ? age + ' days ago' : 'Today'),
      }),
    ]);
    for (const [key, value] of Object.entries({
      'Public name': r.display_name,
      Address: r.slug_wanted,
      Contact: r.contact_name,
      Email: r.contact_email,
      Country: r.country,
      Formats: r.format_interest?.join(', '),
      'Events per year': r.events_per_year,
      Size: r.size_band,
      'Plan interest': r.plan_interest,
      Message: r.message,
      Reason: r.decision_note,
    })) {
      if (value != null)
        card.append(el('p', { className: 'adm-member-email', text: key + ' · ' + value }));
    }
    if (r.status !== 'pending') return card;
    const slug = el('input', {
      className: 'field-input',
      attrs: { value: r.slug_wanted, maxlength: 40 },
    });
    const note = el('input', { className: 'field-input', attrs: { maxlength: 300 } });
    const check = el('p', { attrs: { role: 'status' } });
    const approve = el('button', { className: 'btn btn-primary tap-target', text: 'Approve' });
    const reject = el('button', { className: 'btn btn-outline tap-target', text: 'Reject' });
    const feedback = el('p', { attrs: { role: 'alert', tabindex: -1 } });
    card.append(
      el('div', { className: 'adm-section' }, [
        el('label', { text: 'Permanent address' }, [slug]),
        check,
        el('p', { text: 'Starting plan · Community' }),
        approve,
        el('label', { text: 'Rejection reason sent by email (optional)' }, [note]),
        reject,
        feedback,
      ]),
    );
    let timer;
    function verify() {
      clearTimeout(timer);
      const value = slug.value;
      check.textContent = 'Checking address…';
      timer = setTimeout(async () => {
        if (gone || !card.open) return;
        const { data } = await ctx.callFunction('org-signup', { action: 'slug', slug: value });
        if (slug.value === value)
          check.textContent = data?.available
            ? 'Available'
            : data
              ? 'Choose another address.'
              : 'Could not check address.';
      }, 350);
    }
    card.ontoggle = slug.oninput = verify;
    async function decide(action) {
      if (refresh.disabled) return;
      refresh.disabled = true;
      for (const b of list.querySelectorAll('button,input')) b.disabled = true;
      feedback.textContent = 'Saving…';
      const { data, error } = await ctx.callFunction('org-signup', {
        action,
        id: r.id,
        slug: slug.value,
        note: note.value,
      });
      if (gone) return;
      if (data?.ok) {
        await load(
          (action === 'approve' ? 'Approved. ' : 'Rejected. ') +
            (data.sent
              ? 'Email sent.'
              : 'Email failed.' +
                (action === 'approve' ? ' Tell the owner to use Forgot password?' : '')),
        );
        status.focus();
        return;
      }
      feedback.textContent =
        error?.hint && error.hint !== 'server_error'
          ? describeAdminError(error)
          : 'Outcome unknown. Refresh before trying again.';
      refresh.disabled = false;
      for (const b of list.querySelectorAll('button,input')) b.disabled = false;
      feedback.focus();
    }
    approve.onclick = () => decide('approve');
    reject.onclick = () => decide('reject');
    return card;
  }
  refresh.onclick = () => load();
  load();
  return {
    unmount() {
      gone = true;
      root.remove();
    },
  };
}
