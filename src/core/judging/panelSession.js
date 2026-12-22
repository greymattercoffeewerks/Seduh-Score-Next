import { el } from '../dom.js';
import { getSupabase } from '../supabaseClient.js';
import { buildQrBlock } from '../qrBlock.js';
import '../qrBlock.css';
import { buildPassUrl } from './passLink.js';
import { organiserPanel } from './organiserPanel.js';
import { validatePanel } from './panel.js';
import { button, control } from './judgingControls.js';

function issueForm(passes, roles, issue) {
  const choices = Array.from({ length: 9 }, (_, i) => ({
    key: i + 1,
    label: String(i + 1),
  })).filter(({ key }) => !passes.some((p) => p.seat === key));
  const available = roles.filter(
    (role) => role !== 'head' || !passes.some((p) => p.role_key === 'head'),
  );
  if (!choices.length || !available.length) return el('p', { text: 'No available seat or role.' });
  const form = el('form', { className: 'judge-controls card' }, [
    el('h3', { text: 'New judge' }),
    control('Judge name', { name: 'judge', required: '', maxlength: 80 }),
    control('Seat', { name: 'seat' }, choices),
    control(
      'Role',
      { name: 'position' },
      available.map((key) => ({ key, label: key })),
    ),
    el('button', {
      text: 'Issue pass',
      className: 'btn btn-primary tap-target',
      attrs: { type: 'submit' },
    }),
  ]);
  form.onsubmit = (e) => {
    e.preventDefault();
    const { judge, seat, position } = form.elements;
    issue({ seat: Number(seat.value), name: judge.value.trim(), role: position.value });
  };
  return form;
}

// Only the issuing response contains the pass. Keep the URL in this card's
// closure, never in the roster, browser storage or printable text.
function passCard(person, url, isTest, notice) {
  const card = el('section', { className: 'card judge-controls judge-print' });
  if (isTest) card.append(el('strong', { text: 'TEST EVENT' }));
  card.append(
    el('h3', { text: person.name + ' · Seat ' + person.seat }),
    buildQrBlock({
      url,
      caption: 'Scan to judge · ' + person.role,
      label: 'Keep this pass private.',
    }),
    el('p', { text: 'Copy or print now. This pass is shown only once.' }),
    button('Copy pass link', async () => {
      try {
        await navigator.clipboard.writeText(url);
        notice.textContent = 'Pass link copied.';
      } catch {
        notice.textContent = 'Copy unavailable. Scan or print the code.';
      }
    }),
    button('Print pass', () => window.print()),
    button('Dismiss pass', () => card.remove()),
  );
  return card;
}

// Adapter supplies the configured role keys and the unit whose progress is shown.
// Live approvals and one-time pass issuance require an immediate RPC reply.
export async function mountOrganiserPanel(
  root,
  { orgId, eventId, unitId, roles, isTest, pinRequired = false, client = getSupabase() },
) {
  const notice = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const ticket = el('div'),
    view = el('div', { className: 'judge-controls' });
  const refresh = button('Refresh panel', () => run(load));
  const shell = el('section', { className: 'judge-controls' });
  if (isTest) shell.append(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
  shell.append(notice, ticket, refresh, view);
  root.replaceChildren(shell);
  let busy = false;
  async function rpc(name, args) {
    const { data, error } = await client.rpc(name, { p_org_id: orgId, ...args });
    if (error || !data) throw error;
    return data;
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    view.inert = true;
    refresh.disabled = true;
    notice.textContent = 'Updating…';
    try {
      notice.textContent = (await task()) ?? '';
    } catch (error) {
      // A lost issue reply may already have filled the seat. Do not offer a
      // second issue from an old roster (the server would replace the pass).
      view.replaceChildren();
      notice.textContent =
        error?.hint === 'pin_not_confirmed'
          ? 'Check the judge’s PIN before approving.'
          : error?.hint === 'grant_exists'
            ? 'Early access is already granted.'
            : 'Could not confirm. Refresh before trying again.';
    } finally {
      busy = false;
      view.inert = false;
      refresh.disabled = false;
    }
  }
  function change(name, args, apply) {
    return run(async () => {
      const result = await rpc(name, { p_operation_id: crypto.randomUUID(), ...args });
      const message = apply?.(result);
      view.replaceChildren();
      await load();
      return message;
    });
  }
  function headAccess(pass) {
    // The list returns the live grant id, so any browser can revoke it.
    const grant = pass.reopen_grant_id;
    return el('section', { className: 'judge-controls card' }, [
      el('h3', { text: 'Head judge · ' + pass.judge_name }),
      el('p', {
        text: 'Early access lets this judge reopen a sheet before all judges have scored.',
      }),
      grant
        ? button('Revoke early access', () =>
            change('judge_revoke_head_reopen', { p_grant_id: grant }),
          )
        : button('Grant early access', () =>
            change('judge_grant_head_reopen', { p_pass_id: pass.pass_id, p_reason: null }),
          ),
    ]);
  }
  // The one place a token is shown: in a card that holds it in a closure (never the roster, storage or printable text).
  function showPass(person, result, message = 'Pass issued.') {
    const url = buildPassUrl(location.origin, result?.token);
    if (!url) return 'The link cannot be shown again. Reprint the pass to get a new one.';
    ticket.replaceChildren(passCard(person, url, isTest, notice));
    ticket.querySelector('button').focus();
    return message;
  }
  async function load() {
    const [{ rows: passes }, progress] = await Promise.all([
      rpc('judge_list_passes', { p_event_id: eventId }),
      rpc('judge_progress', { p_unit_id: unitId }),
    ]);
    const rows = passes.map((p) => ({
      seat: p.seat,
      name: p.judge_name,
      roleLabel: p.role_key,
      passState: p.status,
      // A replacement phone waits beside the approved one: show and approve that one.
      deviceState: p.pending_device_id ? 'pending' : p.device_state,
      deviceLabel: p.pending_device_id ? p.pending_device_label : p.device_label,
      submitted: progress.seats.some((s) => s.seat === p.seat && s.submitted === true),
    }));
    const at = (seat) => passes.find((p) => p.seat === seat);
    const list = organiserPanel(
      { rows, progress, allIn: progress.complete === true, pinRequired, isTest, showBanner: false },
      {
        onApprove: (seat, pin = false) =>
          change('judge_approve_device', {
            p_pass_id: at(seat).pass_id,
            p_device_id: at(seat).pending_device_id ?? at(seat).device_id,
            p_pin_confirmed: pin,
          }),
        onReprint: (seat) =>
          change('judge_reprint_pass', { p_pass_id: at(seat).pass_id }, (result) =>
            showPass(
              { name: at(seat).judge_name, seat, role: at(seat).role_key },
              result,
              'Pass reprinted. The old QR no longer works; approve the judge’s phone when they scan this one.',
            ),
          ),
        onRevoke: (seat) =>
          change('judge_revoke_pass', { p_pass_id: at(seat).pass_id }, () => {
            ticket.replaceChildren();
          }),
      },
    );
    view.replaceChildren(list);
    const head = passes.find((p) => p.role_key === 'head');
    if (head) view.append(headAccess(head));
    view.append(
      issueForm(passes, roles, (person) => {
        const seats = passes.map((p) => ({ seat: p.seat, name: p.judge_name, role: p.role_key }));
        if (!validatePanel({ seats: [...seats, person] }).ok) {
          notice.textContent = 'Check the judge name, seat and role.';
          return;
        }
        change(
          'judge_issue_pass',
          {
            p_event_id: eventId,
            p_seat: person.seat,
            p_role: person.role,
            p_judge_name: person.name,
            p_judge_ref: null,
          },
          (result) => showPass(person, result),
        );
      }),
    );
  }
  await run(load);
}
