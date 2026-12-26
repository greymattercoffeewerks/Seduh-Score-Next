// The sweep's email: "your Seduh ID is ready to claim", with the person's OWN one-time link. Only the event's name, the
// organiser's name and the link: nothing the registrant typed, no placing, no name (whoever fills in a public form chooses
// the address, so the email must be harmless to a stranger).
import {
  button,
  eyebrow,
  footerText,
  frame,
  heading,
  muted,
  para,
} from '../_shared/emailLayout.js';

export const WHY =
  'You received this because you ticked "Email me my Seduh ID link" when you registered.';
export const FROM = 'Seduh Score <registrations@send.seduhscore.com>';
export const RESEND_URL = 'https://api.resend.com/emails';

export function buildPersonalInvite({ eventName, orgName, link }) {
  const subject = `Your Seduh ID is ready to claim (${eventName})`;
  const text =
    `Hello,\n\n` +
    `The results of ${eventName}, run by ${orgName}, have been checked and your free Seduh ID is ready to claim. You asked us to email you the link.\n\n` +
    `Open this link:\n${link}\n\n` +
    `It works once and expires in 72 hours. We email a code to the address you give, and every claim is checked before it is approved. ` +
    `You must be 18 or over, you choose what is shown, and nothing is shared with third parties. If this was not you, ignore this email.\n` +
    footerText(WHY);
  const bodyHtml =
    eyebrow('Seduh ID') +
    heading('Your Seduh ID is ready') +
    para(
      `The results of ${eventName}, run by ${orgName}, have been checked and your free Seduh ID is ready to claim. You asked us to email you the link.`,
    ) +
    button('Claim my Seduh ID', link) +
    muted(
      'This link works once and expires in 72 hours. We email a code to the address you give, and every claim is checked before it is approved. You must be 18 or over, you choose what is shown, and nothing is shared with third parties. If this was not you, ignore this email.',
    );
  const html = frame({
    title: subject,
    preheader: `Claim your Seduh ID for ${eventName}.`,
    bodyHtml,
    why: WHY,
  });
  return { subject, text, html };
}

/** One send; { ok, status }. Never logs the address, the link or Resend's message. */
export async function sendPersonalInvite(fetchFn, apiKey, to, parts) {
  const { subject, text, html } = buildPersonalInvite(parts);
  try {
    const res = await fetchFn(RESEND_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], subject, text, html }),
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 'threw' };
  }
}
