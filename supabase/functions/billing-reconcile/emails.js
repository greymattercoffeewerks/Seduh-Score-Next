// The billing emails (receipt, failed payment, Annual reminders), built on the same shared frame as the organiser
// signup emails so they look and read alike: branded header, light and dark, seller in the footer, escaped values.
// Each returns { subject, text, html }. Amounts are BND only (no USD estimate on mail). Test orders are marked
// at the top of the subject and the body.
import {
  frame,
  para,
  muted,
  heading,
  button,
  footerText,
  detailTable,
  amountPanel,
  notice,
  eyebrow,
  SELLER,
} from '../_shared/emailLayout.js';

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
const TEST_NOTE = ['TEST PAYMENT', 'This is a rehearsal. No real money was taken.'];

// One layout for every billing email: [test notice] eyebrow, heading, text, [amount panel], [detail rows], [button],
// small print. `panel` is { label, amount, note }; `details` is a list of [label, value] pairs (empty values are dropped).
function build({
  m,
  subject,
  preheader,
  eyebrowText,
  title,
  paras,
  panel,
  details,
  link,
  mutedParas = [],
  why,
}) {
  const rowsList = (details ?? []).filter(([, v]) => v);
  const bodyHtml =
    (m.test ? notice(...TEST_NOTE) : '') +
    eyebrow(eyebrowText) +
    heading(title) +
    paras.map(para).join('') +
    (panel ? amountPanel(panel.label, panel.amount, panel.note) : '') +
    (rowsList.length ? detailTable(rowsList) : '') +
    (link ? button(link.label, link.href) : '') +
    mutedParas.map(muted).join('');
  const text =
    (m.test ? TEST_NOTE.join(': ') + '\n\n' : '') +
    eyebrowText.toUpperCase() +
    '\n' +
    title +
    '\n\n' +
    paras.join('\n\n') +
    '\n\n' +
    (panel
      ? panel.label + ': ' + panel.amount + (panel.note ? ' (' + panel.note + ')' : '') + '\n\n'
      : '') +
    (rowsList.length ? rowsList.map(([k, v]) => k + ': ' + v).join('\n') + '\n\n' : '') +
    (link ? link.label + ': ' + link.href + '\n\n' : '') +
    mutedParas.join('\n\n') +
    '\n' +
    footerText(why);
  const full = (m.test && !String(m.number ?? '').startsWith('TEST') ? 'TEST · ' : '') + subject;
  return { subject: full, text, html: frame({ title: full, preheader, bodyHtml, why }) };
}

export function billingEmail(m, billing) {
  const r = m.receipt ?? {};
  if (m.kind === 'paid') {
    return build({
      m,
      subject: `Receipt ${m.number}: payment received`,
      preheader: `${bnd(m.amount)} received for ${planLabel(m.sku)}.`,
      eyebrowText: 'Receipt ' + m.number,
      title: 'Payment received',
      paras: ['Thank you. Your payment was received and your plan is active.'],
      panel: { label: 'Amount paid', amount: bnd(m.amount), note: planLabel(m.sku) + ' plan' },
      details: [
        ['Receipt number', String(m.number)],
        ['Date paid', m.paidAt ? day(m.paidAt) : ''],
        ['Plan', planLabel(m.sku)],
        ['Event', m.event],
        ['Covers', r.from ? day(r.from) + ' to ' + day(r.until, true) : ''],
        ['Organisation', r.organisation],
        ['Billed to', r.name],
        ['Seller', r.seller || SELLER],
        ['Registration no.', r.registration],
      ],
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
      eyebrowText: 'Payment',
      title: 'Your payment was not completed',
      paras: [
        'The payment did not go through, so nothing was charged and your plan has not changed. You can try again at any time.',
      ],
      details: [
        ['Plan', m.sku ? planLabel(m.sku) : ''],
        ['Amount', m.amount ? bnd(m.amount) : ''],
        ['Organisation', m.org || r.organisation],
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
      eyebrowText: 'Operator alert',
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
      ],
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
    eyebrowText: 'Renewal',
    title: `Your Annual plan ends in ${days} days`,
    paras: [
      'Renew in Billing to keep your plan running without a break. We never charge automatically.',
    ],
    details: [
      ['Plan', planLabel(m.sku)],
      ['Ends', r.until ? day(r.until, true) : ''],
      ['Organisation', r.organisation],
    ],
    link: { label: 'Open Billing', href: billing },
    why: 'You received this because your organisation has an Annual plan on Seduh Score.',
  });
}
