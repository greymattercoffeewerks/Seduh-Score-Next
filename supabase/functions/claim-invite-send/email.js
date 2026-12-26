// The "claim your Seduh ID" email: the event's name, and the event's claim link. Nothing else: no placing, no name, nothing
// the registrant typed (whoever fills in a public form chooses the address, so the email must be harmless to a stranger).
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

export function buildClaimInvite({ eventName, orgName, link }) {
  const subject = `Claim your Seduh ID for ${eventName}`;
  const text =
    `Hello,\n\n` +
    `The results of ${eventName}, run by ${orgName}, are published. You asked us to email you the link to claim your free Seduh ID.\n\n` +
    `Open this link, find your name and tap it:\n${link}\n\n` +
    `If your name is not there yet, the results are still being checked (usually within a day). Open the same link again later; it works for 30 days.\n\n` +
    `We email a code to the address you give, and every claim is checked before it is approved. You must be 18 or over, ` +
    `you choose what is shown, and nothing is shared with third parties. If this was not you, ignore this email.\n` +
    footerText(WHY);
  const bodyHtml =
    eyebrow('Seduh ID') +
    heading('Claim your Seduh ID') +
    para(
      `The results of ${eventName}, run by ${orgName}, are published. You asked us to email you the link to claim your free Seduh ID.`,
    ) +
    button('Find my name', link) +
    muted(
      'If your name is not there yet, the results are still being checked (usually within a day). Open the same link again later; it works for 30 days.',
    ) +
    muted(
      'We email a code to the address you give, and every claim is checked before it is approved. You must be 18 or over, you choose what is shown, and nothing is shared with third parties. If this was not you, ignore this email.',
    );
  const html = frame({
    title: subject,
    preheader: `Claim your Seduh ID for ${eventName}.`,
    bodyHtml,
    why: WHY,
  });
  return { subject, text, html };
}

export const FROM = 'Seduh Score <registrations@send.seduhscore.com>';
export const RESEND_URL = 'https://api.resend.com/emails';

/** One send; { ok, status }. Never logs the address or Resend's message. */
export async function sendClaimInvite(fetchFn, apiKey, to, parts) {
  const { subject, text, html } = buildClaimInvite(parts);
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
