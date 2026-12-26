// The competitor registration confirmation email: its words, and the one call that sends it through Resend. Shared by
// the registration-submit function (the first email, straight after a registration) and registration-email (a retry, or
// the organiser's "send it again"). Nothing the registrant typed goes into it: whoever fills in the public form chooses the
// address, so the email carries only the organiser's and the database's words (event, organiser, reference, fee note).
export const FROM = 'Seduh Score <registrations@send.seduhscore.com>';
export const RESEND_URL = 'https://api.resend.com/emails';
// Imported late (emailLayout imports escapeHtml from here): function declarations hoist, so the cycle is safe.
import { frame, footerText } from './emailLayout.js';

export function escapeHtml(s) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

// "14 Jan 2027, 09:14" in Brunei time: every organisation is in Brunei today; give organisations a time zone before one is not.
export function formatWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Brunei',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

// The event's info page, when the database names one. Only our own address, and only the exact shape, ever goes in.
const INFO_BASE = 'https://www.seduhscore.com/app/#/info/';
export function infoPageUrl(path) {
  return /^[a-z0-9-]+\/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(path ?? '')
    ? INFO_BASE + path
    : null;
}

// The email itself, from the database's payload. Plain text first; the HTML says the same.
// One line about Seduh ID (nudge, 2026-12-19). It carries no link: the identity does not exist until a result is reviewed.
export const SEDUH_ID_LINE =
  'After the event, you can claim a free Seduh ID: a page for your published results. Your organiser can send you the link once results are published. You must be 18 or over, you choose what is shown, and nothing is shared with third parties.';

export function buildEmail(p) {
  const test = p.is_test ? 'TEST EVENT: this is a rehearsal, not a real registration.\n\n' : '';
  const fee = p.fee ?? {};
  const feeLines = [];
  if (fee.mode === 'deadline' && fee.due_at) {
    feeLines.push(
      `Please pay the entry fee by ${formatWhen(fee.due_at)} (Brunei time), quoting your reference.`,
    );
    feeLines.push('If it is not received by then, your place may be given up.');
  } else if (fee.mode === 'open') {
    feeLines.push('Please pay the entry fee to the organiser, quoting your reference.');
  }
  if (fee.note) feeLines.push(`From the organiser: ${fee.note}`);
  const infoUrl = infoPageUrl(p.info_path);
  const subject = `${p.is_test ? '[TEST] ' : ''}Your registration for ${p.event_name}: ${p.reference}`;
  const text =
    test +
    `Hello,\n\n` +
    `Thank you for registering for ${p.event_name}, run by ${p.org_name}.\n\n` +
    `Your reference: ${p.reference}\n\n` +
    (infoUrl
      ? `Venue, times, rules and updates:\n${infoUrl}\nYour reference also opens the briefing link there, if there is one.\n\n`
      : '') +
    (feeLines.length ? feeLines.join('\n') + '\n\n' : '') +
    `Seduh Score takes no payment: the organiser collects any fee directly and confirms it.\n` +
    `Your details are shared with ${p.org_name} only. If you did not register, you can ignore this email.\n` +
    `\n${SEDUH_ID_LINE}\n` +
    footerText('You received this because this address was entered on a registration form.');
  const bodyHtml =
    (p.is_test
      ? `<p><strong>TEST EVENT:</strong> this is a rehearsal, not a real registration.</p>`
      : '') +
    `<p>Hello,</p>` +
    `<p>Thank you for registering for <strong>${escapeHtml(p.event_name)}</strong>, run by ${escapeHtml(p.org_name)}.</p>` +
    `<p>Your reference: <strong style="font-size:1.25em;letter-spacing:0.05em">${escapeHtml(p.reference)}</strong></p>` +
    (infoUrl
      ? `<p><a href="${escapeHtml(infoUrl)}">Venue, times, rules and updates</a><br>Your reference also opens the briefing link there, if there is one.</p>`
      : '') +
    feeLines.map((l) => `<p>${escapeHtml(l)}</p>`).join('') +
    `<p>Seduh Score takes no payment: the organiser collects any fee directly and confirms it.<br>` +
    `Your details are shared with ${escapeHtml(p.org_name)} only. If you did not register, you can ignore this email.</p>` +
    `<p>${escapeHtml(SEDUH_ID_LINE)}</p>`;
  const html = frame({
    title: subject,
    preheader: `Your reference is ${p.reference}.`,
    bodyHtml,
    why: 'You received this because this address was entered on a registration form.',
  });
  return { subject, text, html };
}

// Sends one email; true when Resend accepted it. Never logs the address or Resend's message (the caller logs a code).
export async function sendRegistrationEmail(fetchFn, apiKey, payload) {
  const { subject, text, html } = buildEmail(payload);
  try {
    const res = await fetchFn(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [payload.to], subject, text, html }),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 'threw' };
  }
}
