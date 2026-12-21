import { apply, rpc, post, logBillingError } from '../_shared/payment/http.js';
import { FROM, RESEND_URL } from '../_shared/registrationEmail.js';
import { billingEmail } from './emails.js';
export function message(m, billing) {
  return billingEmail(m, billing);
}
export const handleRequest = post(async (req, d) => {
  if (!d.scheduled) throw Error();
  let failed = 0;
  for (const row of await rpc(d.service, 'billing_pending', { p_ref: null })) {
    try {
      const result = row.ref ? await d.adapter.fetchStatus(row.ref) : { status: 'pending' };
      if (result.status === 'pending') {
        if (Date.now() - Date.parse(row.created) < 86400000) continue;
        result.status = 'expired';
      }
      await apply(d.service, row.id, result);
    } catch (error) {
      logBillingError(error, 'Order reconciliation failed');
      failed++;
    }
  }
  for (const m of await rpc(d.service, 'billing_mail', { p_ack: null, p_kind: null })) {
    try {
      if (!d.resend) throw Error('Missing mail configuration');
      const res = await d.fetch(RESEND_URL, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + d.resend,
          'Content-Type': 'application/json',
          'Idempotency-Key': m.id + '-' + m.kind,
        },
        body: JSON.stringify({ from: FROM, to: [m.email], ...message(m, d.billing) }),
      });
      if (!res.ok) throw Error('Mail delivery failed');
      await rpc(d.service, 'billing_mail', { p_ack: m.id, p_kind: m.kind });
    } catch (error) {
      logBillingError(error, 'Receipt or reminder failed');
      failed++;
    }
  }
  return { failed };
});
