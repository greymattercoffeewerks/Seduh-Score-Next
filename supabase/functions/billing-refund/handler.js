import { post, rpc } from '../_shared/payment/http.js';
export const handleRequest = post(async (req, d) => {
  const {
    id,
    voidOrder,
    minor = null,
    day = null,
    reference = null,
    reason = null,
  } = await req.json();
  const { ref } = await rpc(d.caller, 'admin_billing_refund', {
    p_id: id,
    p_void: voidOrder,
    p_minor: minor,
    p_day: day,
    p_ref: reference,
    p_reason: reason,
  });
  if (ref) {
    try {
      const result = await d.adapter.void({ providerRef: ref, idempotencyKey: 'void:' + id });
      if (result.status !== 'voided') throw Error();
    } catch (e) {
      // Unknown outcome stays reserved until checked, never risk a second refund.
      if (e.message !== 'void_window_closed') throw e;
      await rpc(d.service, 'billing_finish_void', { p_id: id, p_ok: false });
      throw Object.assign(Error(), { hint: e.message });
    }
    await rpc(d.service, 'billing_finish_void', { p_id: id, p_ok: true });
  }
  return { ok: true };
});
