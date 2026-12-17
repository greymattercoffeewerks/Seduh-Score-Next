import { estimateUsd } from './fxEstimate.js';
export const planName = {
  annual: 'Annual',
  annual_founding: 'Annual · founding rate',
  per_event: 'Per-event',
};
export function price(row, rate) {
  if (!row) return 'Unavailable';
  const amount = row.amount_minor / 100;
  const usd = estimateUsd(amount, rate);
  return 'BND ' + amount.toFixed(2) + (usd ? ' · ' + usd + ' (estimate)' : '');
}
export function current(grants, now = Date.now()) {
  return grants.filter(
    (g) =>
      !g.revoked_at &&
      Date.parse(g.valid_from) <= now &&
      (!g.valid_until || Date.parse(g.valid_until) > now),
  );
}
export function date(s) {
  return new Date(s).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Brunei',
  });
}
