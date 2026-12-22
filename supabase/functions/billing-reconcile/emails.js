// The billing emails (receipt, failed payment, Annual reminders), built on the same shared frame as the organiser
// signup emails so they look and read alike: branded header, light and dark, seller in the footer, escaped values.
// Each returns { subject, text, html }. Amounts are BND only (no USD estimate on mail). Test orders are marked
// at the top of the subject and the body.
import { frame, para, muted, heading, button, footerText, SELLER } from '../_shared/emailLayout.js';
import { escapeHtml } from '../_shared/registrationEmail.js';

const PLAN = {
  annual: 'Annual',
  annual_founding: 'Annual (founding rate)',
  per_event: 'Per-event',
};
export const planLabel = (sku) => PLAN[sku] ?? 'Seduh Score plan';
const bnd = (minor) => 'BND ' + (Number(minor) / 100).toFixed(2);
// A date in Brunei time ("14 Jan 2027"); anything unreadable is shown as written.
function day(iso, endExclusive = false) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return String(iso ?? '');
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Brunei',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(endExclusive ? t - 1 : t));
}
function rows(list) {
  const cell =
    'padding:8px 0;border-bottom:1px solid #dfe4e2;font-size:14px;line-height:1.45;vertical-align:top';
  return (
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px;border-collapse:collapse">' +
    list
      .map(
        ([k, v]) =>
          `<tr><td style="${cell};color:#3a4448;width:38%">${escapeHtml(k)}</td><td style="${cell};font-weight:600">${escapeHtml(v)}</td></tr>`,
      )
      .join('') +
    '</table>'
  );
}
function build({ m, subject, preheader, title, paras, details, link, mutedParas = [], why }) {
  const testNote = m.test ? 'TEST PAYMENT: this is a rehearsal. No real money was taken.' : '';
  const bodyHtml =
    (testNote ? `<p style="margin:0 0 14px"><strong>${escapeHtml(testNote)}</strong></p>` : '') +
    heading(title) +
    paras.map(para).join('') +
    (details ? rows(details) : '') +
    (link ? button(link.label, link.href) : '') +
    mutedParas.map(muted).join('');
  const text =
    (testNote ? testNote + '\n\n' : '') +
    title +
    '\n\n' +
    paras.join('\n\n') +
    '\n\n' +
    (details ? details.map(([k, v]) => k + ': ' + v).join('\n') + '\n\n' : '') +
    (link ? link.label + ': ' + link.href + '\n\n' : '') +
    mutedParas.join('\n\n') +
    '\n' +
    footerText(why);
  const full = (m.test ? 'TEST · ' : '') + subject;
  return { subject: full, text, html: frame({ title: full, preheader, bodyHtml, why }) };
}

export function billingEmail(m, billing) {
  const r = m.receipt ?? {};
  if (m.kind === 'paid') {
    return build({
      m,
      subject: `Receipt ${m.number}: payment received`,
      preheader: `${bnd(m.amount)} received for ${planLabel(m.sku)}.`,
      title: 'Payment received',
      paras: ['Thank you. Your payment was received and your plan is active.'],
      details: [
        ['Receipt number', String(m.number)],
        ['Seller', r.seller || SELLER],
        ...(r.registration ? [['Registration', r.registration]] : []),
        ['Organisation', r.organisation],
        ['Billed to', r.name],
        ['Plan', planLabel(m.sku)],
        ['Covers', day(r.from) + ' to ' + day(r.until, true)],
        ['Amount paid', bnd(m.amount)],
      ].filter(([, v]) => v),
      link: { label: 'Open Billing', href: billing },
      mutedParas: [
        'Keep this email as your receipt. You can also print it from Billing. There is no automatic renewal.',
        'A refund is possible within 7 days of payment under the refund terms. Reply to this email to ask.',
      ],
      why: 'You received this because a payment was made for your organisation on Seduh Score.',
    });
  }
  if (m.kind === 'failed') {
    return build({
      m,
      subject: 'Payment not completed',
      preheader: 'Nothing was charged. You can try again in Billing.',
      title: 'Your payment was not completed',
      paras: [
        'The payment did not go through, so your plan has not changed. You can try again at any time.',
      ],
      link: { label: 'Retry payment in Billing', href: billing },
      why: 'You received this because a payment was attempted for your organisation on Seduh Score.',
    });
  }
  if (m.kind === 'late-operator') {
    return build({
      m,
      subject: 'Late payment needs a decision',
      preheader: `${bnd(m.amount)} arrived after the order closed. Nothing was granted.`,
      title: 'A payment arrived after its order closed',
      paras: [
        'The provider reports a payment for an order that was already closed here. No plan was granted and the order was not changed. Decide whether to refund it in the Pocket portal or grant the plan by hand.',
      ],
      details: [
        ['Order', String(m.id)],
        ['Organisation', m.org],
        ['Order status', m.orderStatus],
        ['Plan', planLabel(m.sku)],
        ['Order amount', bnd(m.amount)],
      ].filter(([, v]) => v),
      mutedParas: [
        'This alert is sent once per order. The same event is in the admin audit log as billing.late_payment.',
      ],
      why: 'You received this because you operate Seduh Score payments.',
    });
  }
  const days = String(m.kind).split('-')[1];
  return build({
    m,
    subject: 'Annual renewal reminder',
    preheader: `Your Annual plan ends in ${days} days.`,
    title: `Your Annual plan ends in ${days} days`,
    paras: [
      'Renew in Billing to keep your plan running without a break. We never charge automatically.',
    ],
    link: { label: 'Open Billing', href: billing },
    why: 'You received this because your organisation has an Annual plan on Seduh Score.',
  });
}
