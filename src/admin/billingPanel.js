import { confirmDialog } from '../core/feedback.js';
import { el } from '../core/dom.js';
import { ask } from './panelRequest.js';
import { describeAdminError } from './adminErrors.js';
const money = (n) => 'BND ' + (n / 100).toFixed(2);
const button = (text) => el('button', { text, className: 'btn btn-outline tap-target' });
const input = (type = 'text') => el('input', { className: 'field-input', attrs: { type } });
const label = (text, node) => el('label', { text, className: 'form-field' }, [node]);
export function mountBillingPanel(host, ctx) {
  let gone = false;
  const status = el('p', { attrs: { role: 'status', tabindex: -1 } });
  const orders = el('div', { className: 'adm-section' });
  const grant = button('Create founding code'),
    revoke = button('Revoke unused code'),
    refresh = button('Refresh');
  const result = el('p', { attrs: { role: 'status' } });
  const id = input();
  const done = button('I saved the code');
  done.hidden = true;
  const root = el('section', { className: 'adm-section' }, [
    el('h1', { text: 'Billing', attrs: { tabindex: -1, 'data-heading': 'true' } }),
    grant,
    result,
    done,
    label('Code ID', id),
    revoke,
    refresh,
    status,
    orders,
  ]);
  host.append(root);
  done.onclick = () => {
    result.textContent = '';
    grant.disabled = false;
    done.hidden = true;
  };
  async function issue(remove) {
    const action = remove ? revoke : grant;
    if (remove && !id.value.trim()) return;
    action.disabled = true;
    const { data, error } = await ask(ctx, 'admin_billing_code', {
      p_revoke: remove ? id.value.trim() : null,
      p_expiry: null,
    });
    if (gone) return;
    if (error || (!remove && !data?.code)) {
      status.textContent = 'Outcome unknown. Check the audit log.';
      action.disabled = false;
      return;
    }
    if (remove) {
      status.textContent = 'Code revoked.';
      revoke.disabled = false;
      return;
    }
    result.textContent = 'Shown once · ' + data.code + ' · ID ' + data.id;
    done.hidden = false;
  }
  grant.onclick = () => issue(false);
  revoke.onclick = () => issue(true);
  async function load(note = '') {
    refresh.disabled = true;
    orders.replaceChildren();
    const { data, error } = await ask(ctx, 'admin_billing_orders');
    if (gone) return;
    refresh.disabled = false;
    status.textContent = error ? describeAdminError(error) : note;
    for (const o of data || []) {
      const row = el('details', { className: 'card' }, [
        el('summary', {
          className: 'tap-target',
          text: [
            o.test ? 'TEST' : null,
            o.status === 'disputed' ? 'Review payment mismatch' : o.status,
            o.organisation,
            o.sku,
            money(o.minor),
          ]
            .filter(Boolean)
            .join(' · '),
        }),
        el('p', { text: o.id }),
        el('p', { text: 'Estimated net after provider fee · ' + money(o.net) }),
      ]);
      orders.append(row);
      if (!['paid', 'partially_refunded'].includes(o.status)) continue;
      const amount = input(),
        day = input('date'),
        ref = input(),
        reason = input(),
        cancel = button('Cancel same-day payment'),
        record = button('Record manual refund');
      amount.inputMode = 'decimal';
      if (o.status === 'paid') row.append(cancel);
      row.append(
        el('p', {
          text:
            'Record only after refunding in the Pocket Pay portal. This moves no money. Remaining ' +
            money(o.remaining),
        }),
        label('Refund amount in BND', amount),
        label('Portal date', day),
        label('Portal reference', ref),
        label('Override reason if ineligible', reason),
        record,
      );
      async function submit(voidOrder) {
        if (
          !voidOrder &&
          (!/^\d+(\.\d{1,2})?$/.test(amount.value) || !ref.value.trim() || !day.value)
        ) {
          status.textContent = 'Enter the amount, date and reference.';
          status.focus();
          return;
        }
        if (
          !(await confirmDialog({
            title: voidOrder
              ? 'Cancel this payment with the provider?'
              : 'Record this portal refund?',
            body: o.organisation + ' · ' + (voidOrder ? money(o.minor) : 'BND ' + amount.value),
            confirmLabel: voidOrder ? 'Yes, cancel the payment' : 'Record the refund',
            isTest: o.test,
          })) ||
          gone
        )
          return;
        cancel.disabled = record.disabled = refresh.disabled = true;
        const { data, error } = await ctx.callFunction('billing-refund', {
          id: o.id,
          voidOrder,
          reason: reason.value,
          ...(voidOrder
            ? {}
            : {
                minor: Math.round(Number(amount.value) * 100),
                day: day.value,
                reference: ref.value,
              }),
        });
        if (gone) return;
        if (data?.ok) {
          await load('Saved.');
          return;
        }
        status.textContent = ['void_window_closed', 'override_required'].includes(error?.hint)
          ? describeAdminError(error)
          : 'Could not confirm. Refresh and check the portal before retrying.';
        status.focus();
        cancel.disabled = record.disabled = refresh.disabled = false;
      }
      cancel.onclick = () => submit(true);
      record.onclick = () => submit(false);
    }
  }
  refresh.onclick = () => load();
  load();
  return {
    unmount() {
      gone = true;
      root.remove();
    },
    leaveWarning() {
      return result.textContent ? 'Leave without saving the one-time code?' : null;
    },
  };
}
