// The shared frame for every email Seduh Score sends: a branded header, readable light and dark, and a footer that says who
// we are and why the reader got it. Inline CSS (mail clients drop most stylesheets); the <style> block only adds dark mode
// and the narrow-screen padding. Every value passed in as text is escaped here; only `bodyHtml` is trusted markup.
import { escapeHtml } from './registrationEmail.js';

// The site's own mark (the arches and dot of brandMark() in core/dom.js), a static file served from public/email/. Mail clients
// that block images or drop it still show the name beside it, which is live text.
export const MARK_URL = 'https://www.seduhscore.com/email/seduh-mark.png';
export const SELLER = 'Grey Matter Coffee Werks, Brunei Darussalam';
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

export const para = (s) =>
  `<p style="margin:0 0 14px;line-height:1.55;font-size:15px">${escapeHtml(s)}</p>`;
export const muted = (s) =>
  `<p class="muted" style="margin:0 0 14px;line-height:1.55;font-size:13px;color:#3a4448">${escapeHtml(s)}</p>`;
export const heading = (s) =>
  `<h1 style="margin:0 0 12px;font-size:20px;line-height:1.3">${escapeHtml(s)}</h1>`;
export const codeBox = (code) =>
  `<div class="code" style="margin:18px 0;padding:16px;text-align:center;border-radius:10px;background:#e6f4f1;color:#054a43;border:1px solid #cdebe6;font:700 34px/1 ui-monospace,Consolas,monospace;letter-spacing:0.3em">${escapeHtml(code)}</div>`;
export const button = (label, href) =>
  `<p style="margin:0 0 14px"><a class="btn" href="${escapeHtml(href)}" style="display:inline-block;padding:13px 22px;border-radius:8px;background:#065a51;color:#ffffff;text-decoration:none;font-weight:700">${escapeHtml(label)}</a></p>`;

// A receipt-style block: label and value rows, readable in dark mode (classes carry the overrides in frame()).
export function detailTable(list) {
  const cell =
    'padding:9px 0;border-bottom:1px solid #dfe4e2;font-size:14px;line-height:1.45;vertical-align:top';
  return (
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px;border-collapse:collapse">' +
    list
      .map(
        ([k, v]) =>
          `<tr><td class="rk rrow" style="${cell};color:#3a4448;width:36%;padding-right:12px">${escapeHtml(k)}</td><td class="rrow" style="${cell};font-weight:600;text-align:right">${escapeHtml(v)}</td></tr>`,
      )
      .join('') +
    '</table>'
  );
}
// The one big figure of a receipt: a small label, the amount, and an optional line under it.
export const amountPanel = (label, amount, note) =>
  `<div class="amt" style="margin:0 0 20px;padding:16px 18px;border-radius:10px;background:#e6f4f1;color:#054a43;border:1px solid #cdebe6"><div style="font-size:12px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700">${escapeHtml(label)}</div><div style="margin-top:6px;font:700 32px/1.1 ui-monospace,Consolas,monospace">${escapeHtml(amount)}</div>${note ? `<div style="margin-top:6px;font-size:13px">${escapeHtml(note)}</div>` : ''}</div>`;
// A boxed notice in the gold tint (a test payment, a late-payment alert): unmistakable, never a long run of text.
export const notice = (strong, rest) =>
  `<div class="note" style="margin:0 0 18px;padding:12px 14px;border-radius:8px;background:#faf3de;color:#2a2312;border:1px solid #e3d29b;font-size:14px;line-height:1.45"><strong>${escapeHtml(strong)}</strong>${rest ? '<br>' + escapeHtml(rest) : ''}</div>`;
export const eyebrow = (s) =>
  `<p class="eyebrow" style="margin:0 0 6px;font-size:12px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;color:#065a51">${escapeHtml(s)}</p>`;

// preheader: the grey line some inboxes show beside the subject. why: the "you received this because..." sentence.
export function frame({ title, preheader, bodyHtml, why }) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${escapeHtml(title)}</title>
<style>
@media (prefers-color-scheme: dark){
.canvas{background:#0b0e10 !important}.card{background:#12171a !important;border-color:#232b2f !important;color:#f4f6f5 !important}
.muted{color:#93a19e !important}.code{background:#0f2e2b !important;color:#2dd4c0 !important;border-color:#065a51 !important}
.btn{background:#2dd4c0 !important;color:#0b0e10 !important}
.amt{background:#0f2e2b !important;color:#2dd4c0 !important;border-color:#065a51 !important}.rk{color:#93a19e !important}.rrow{border-color:#232b2f !important}
.note{background:#2a2312 !important;color:#f0dfa8 !important;border-color:#5b4a1c !important}.eyebrow{color:#2dd4c0 !important}.foot{background:#0b0e10 !important;color:#93a19e !important;border-color:#232b2f !important}}
@media (max-width:480px){.pad{padding:22px 18px !important}}
</style></head>
<body style="margin:0;padding:0;background:#f4f6f5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="canvas" style="background:#f4f6f5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="card" style="max-width:520px;background:#ffffff;border:1px solid #dfe4e2;border-radius:12px;overflow:hidden;color:#0b0e10;font-family:${FONT}">
<tr><td style="background:#065a51;padding:16px 28px"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle;padding-right:10px"><img src="${MARK_URL}" width="28" height="24" alt="" style="display:block;border:0;outline:none"></td><td style="vertical-align:middle;color:#ffffff;font-weight:700;font-size:18px;letter-spacing:0.06em;line-height:1">Seduh Score</td></tr></table></td></tr>
<tr><td class="pad" style="padding:28px">${bodyHtml}</td></tr>
<tr><td class="foot" style="padding:18px 28px;font-size:12px;line-height:1.6;background:#f4f6f5;color:#3a4448;border-top:1px solid #dfe4e2">Seduh Score &middot; scoring for specialty coffee competitions<br>Operated by ${escapeHtml(SELLER)}<br>${escapeHtml(why)} We never share your address. Questions? Reply to this email.</td></tr>
</table></td></tr></table></body></html>`;
}

export const footerText = (why) =>
  `\n--\nSeduh Score, scoring for specialty coffee competitions\nOperated by ${SELLER}\n${why} We never share your address. Questions? Reply to this email.\n`;
