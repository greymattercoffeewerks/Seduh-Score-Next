// What a host can say about a sample, all optional. Labels are neutral on purpose (a coffee farm, a tea garden, a
// chocolate maker) so Sessions is not coffee-only. A blank field is never shown to anyone.
export const DETAIL_FIELDS = [
  { key: 'maker', label: 'Maker or farm' },
  { key: 'origin', label: 'Origin' },
  { key: 'method', label: 'Process' },
];
export const REVEAL_MODES = ['blind', 'open']; // blind: details wait for the reveal. open: guests see them while tasting.
const MAX_DETAIL = 80;

const clean = (v) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DETAIL);

// Keeps only known keys, trimmed; drops blanks.
export function cleanDetails(details) {
  const out = {};
  for (const { key } of DETAIL_FIELDS) {
    const v = clean(details?.[key]);
    if (v !== '') out[key] = v;
  }
  return out;
}

// The lines a screen may print for one sample: the name (if any) and each filled detail, in a fixed order.
export function infoLines(sample) {
  const lines = [];
  const name = clean(sample.revealName);
  if (name !== '') lines.push({ label: 'Name', value: name });
  for (const { key, label } of DETAIL_FIELDS) {
    const v = sample.details?.[key];
    if (v) lines.push({ label, value: v });
  }
  return lines;
}

// The same lines as one printable string: "Ethiopia Guji · Sample farm · Guji, Ethiopia". Blank ones are skipped.
export const infoText = (sample, separator = ' · ') =>
  infoLines(sample)
    .map((l) => l.value)
    .join(separator);
