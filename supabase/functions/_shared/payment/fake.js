// Adapter v2. Fake references carry the provider fixture across Edge isolates.
// Only references read from the database may be submitted to fetchStatus.
const exponents = { BND: 2, JPY: 0, KWD: 3 };
export function providerUnits(amountMinor, currency) {
  const exponent = exponents[currency];
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0 || !Number.isInteger(exponent))
    throw Error('invalid_amount');
  // Pocket Pay takes minor units, so there is no intermediate float.
  return amountMinor;
}
// Format directly from integer digits so even large safe amounts stay exact.
export function formatMinor(amountMinor, currency) {
  const digits = String(providerUnits(amountMinor, currency));
  const places = exponents[currency];
  if (!places) return digits;
  const padded = digits.padStart(places + 1, '0');
  return padded.slice(0, -places) + '.' + padded.slice(-places);
}
export function fakeAdapter({ env, mode = 'success', now = Date.now }) {
  if (
    env !== 'test' ||
    !['success', 'failure', 'late', 'double', 'abandon', 'cancelled', 'refuse-void'].includes(mode)
  )
    throw Error('disabled');
  return {
    id: 'fake',
    async createCheckout({ orderId, amountMinor, currency, returnUrl, idempotencyKey }) {
      const started = now();
      return {
        providerRef: [
          idempotencyKey,
          mode,
          started,
          providerUnits(amountMinor, currency),
          currency,
        ].join(':'),
        redirectUrl: returnUrl + '?order=' + orderId,
        expiresAt: new Date(started + 86400000).toISOString(),
        successIndicator: crypto.randomUUID(),
      };
    },
    parseReturn(query) {
      const read = (k) => {
        try {
          return String(query?.get(k) ?? '');
        } catch {
          return '';
        }
      };
      return {
        providerRef: read('OrderId'),
        message: read('Message'),
        successIndicator: read('successIndicator'),
      };
    },
    async fetchStatus(ref) {
      const [, scenario, start, minor, currency] = ref.split(':');
      const status =
        scenario === 'failure'
          ? 'failed'
          : scenario === 'cancelled'
            ? 'cancelled'
            : scenario === 'abandon' || (scenario === 'late' && now() - Number(start) < 1200000)
              ? 'pending'
              : 'paid';
      return { status, amountMinor: Number(minor), currency };
    },
    async void({ providerRef }) {
      const [, scenario, start] = providerRef.split(':');
      const day = (ms) => Math.floor((ms + 8 * 3600000) / 86400000);
      const paid = Number(start) + (scenario === 'late' ? 1200000 : 0);
      if (scenario === 'refuse-void' || day(now()) !== day(paid)) throw Error('void_window_closed');
      return { status: 'voided' };
    },
  };
}
