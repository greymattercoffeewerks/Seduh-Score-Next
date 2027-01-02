// The four organiser-signup emails: the words, built on the shared frame. Each returns { subject, text, html }.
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

export const codeEmail = (code) =>
  build({
    subject: 'Your Seduh Score code: ' + code,
    preheader: 'Use this code to confirm your email. It expires in 10 minutes.',
    title: 'Confirm your email',
    paras: [
      'Someone, hopefully you, asked to request an organiser account on Seduh Score for this email address. Enter this code on the request form:',
    ],
    code,
    mutedParas: [
      'The code works once and expires in 10 minutes. Nothing is created until you finish the form and we approve it.',
      "Didn't ask for this? Ignore this email. Nobody can use your address without this code.",
    ],
    why: 'You received this because this address was entered at seduhscore.com.',
  });

export const receivedEmail = () =>
  build({
    subject: 'Seduh Score request received',
    preheader: 'We will reply within 2 working days.',
    title: 'We have your request',
    paras: [
      'Thank you for asking to run your competitions on Seduh Score.',
      'We will reply within 2 working days.',
    ],
    why: 'You received this because this address was used for an organiser request at seduhscore.com.',
  });

export const declinedEmail = (note) =>
  build({
    subject: 'Your Seduh Score request',
    preheader: 'An update on your organiser request.',
    title: 'Your request was declined',
    paras: ['We are not able to set up an organiser account for this request.'].concat(
      note ? ['From us: ' + note] : [],
    ),
    why: 'You received this because this address was used for an organiser request at seduhscore.com.',
  });

export const welcomeEmail = (slug, href) =>
  build({
    subject: 'Welcome to Seduh Score: your organisation is ready',
    preheader: 'Set your password to sign in.',
    title: 'Your organisation is ready',
    paras: [
      'Your organisation is set up on the Community plan.',
      'Your permanent web address name is ' +
        slug +
        '. It can never be changed, because it appears in printed and QR links.',
    ],
    link: { label: 'Set your password', href },
    mutedParas: [
      'This single-use link works for 1 hour. After that, use "Forgot password" on the sign-in page.',
    ],
    why: 'You received this because your organiser request was approved.',
  });

export const readyEmail = (slug) =>
  build({
    subject: 'Your Seduh Score organisation is ready',
    preheader: 'Sign in any time with an emailed code.',
    title: 'You are in',
    paras: [
      'Your organisation is ready on the free Community plan.',
      'Your permanent web address name is ' +
        slug +
        '. It can never be changed, because it appears in printed and QR links.',
      'To come back, open the organiser console and choose "Email me a code". You can set a password later in the console if you prefer one.',
    ],
    link: { label: 'Open the console', href: 'https://www.seduhscore.com/app/' },
    why: 'You received this because this address was used to start an organisation at seduhscore.com.',
  });
