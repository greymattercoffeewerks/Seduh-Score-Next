import { apply, rpc, post, logBillingError } from '../_shared/payment/http.js';
import { FROM, RESEND_URL } from '../_shared/registrationEmail.js';
export function message(m, billing) {
  const subject =
    (m.test ? 'TEST · ' : '') +
    (m.kind === 'paid'
      ? 'Payment received'
      : m.kind === 'failed'
        ? 'Payment failed'
        : 'Annual renewal reminder');
  const r = m.receipt;
  const text =
    m.kind === 'paid'
      ? [
          r.seller,
          r.registration,
          'Receipt ' + m.number,
          r.organisation,
          r.name,
          m.sku,
          r.from + ' – ' + r.until,
          'BND ' + (m.amount / 100).toFixed(2),
        ]
          .filter(Boolean)
          .join('\n')
      : m.kind === 'failed'
        ? 'Retry payment in Billing.'
        : 'Annual ends in ' +
          m.kind.split('-')[1] +
          ' days. Renew in Billing. No automatic charge.';
  return { subject, text: [subject, text, billing].join('\n') };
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
