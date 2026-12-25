// The four emails of the open results submission: the code, the receipt, approved and not published. Each returns { subject, text, html }.
// Subjects are fixed words: nothing the sender typed goes into a header.
import {
  frame,
  para,
  muted,
  heading,
  codeBox,
  button,
  footerText,
} from '../_shared/emailLayout.js';

function build({ subject, preheader, title, paras, mutedParas = [], code, link, why }) {
  const bodyHtml =
    heading(title) +
    paras.map(para).join('') +
    (code ? codeBox(code) : '') +
    (link ? button(link.label, link.href) : '') +
    mutedParas.map(muted).join('');
  const text =
    title +
    '\n\n' +
    paras.join('\n\n') +
    '\n\n' +
    (code ? code + '\n\n' : '') +
    (link ? link.label + ': ' + link.href + '\n\n' : '') +
    mutedParas.join('\n\n') +
    '\n' +
    footerText(why);
  return { subject, text, html: frame({ title: subject, preheader, bodyHtml, why }) };
}

const WHY = 'You received this because this address was used to send results at seduhscore.com.';

export const codeEmail = (code) =>
  build({
    subject: 'Your Seduh Score code: ' + code,
    preheader: 'Use this code to send your results. It expires in 10 minutes.',
    title: 'Confirm your email',
    paras: [
      'Someone, hopefully you, asked to send competition results to Seduh Score from this email address. Enter this code on the results form:',
    ],
    code,
    mutedParas: [
      'The code works once and expires in 10 minutes. Nothing is sent until you finish the form.',
      "Didn't ask for this? Ignore this email. Nobody can use your address without this code.",
    ],
    why: WHY,
  });

export const receivedEmail = (eventName) =>
  build({
    subject: 'Seduh Score received your results',
    preheader: 'We check every submission before it appears.',
    title: 'We have your results',
    paras: [
      'Thank you. We received the results for ' + eventName + '.',
      'We check each submission by hand, usually within 2 working days. Nothing is public until we approve it. We will email you when we decide.',
    ],
    why: WHY,
  });

export const approvedEmail = (eventName, href) =>
  build({
    subject: 'Your results are on Seduh Score',
    preheader: 'They are now public, labelled Organiser-reported.',
    title: 'Your results are published',
    paras: [
      eventName + ' is now in the Seduh Score archive, labelled Organiser-reported.',
      'Competitors can claim their placing with their Seduh ID. If a name or place is wrong, reply to this email and we will look at it.',
    ],
    link: { label: 'View the results', href },
    why: WHY,
  });

export const declinedEmail = (eventName, note) =>
  build({
    subject: 'About your Seduh Score results',
    preheader: 'We could not publish these results.',
    title: "We couldn't publish these results",
    paras: [
      'We could not publish the results for ' + eventName + '. Nothing was made public.',
    ].concat(note ? ['From the reviewer: ' + note] : []),
    mutedParas: [
      'We delete the names you sent 30 days after this email. Reply to this email to reach a person.',
    ],
    why: WHY,
  });
