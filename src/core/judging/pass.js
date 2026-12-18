// Device identifiers are opaque. Only the organiser promotes a pending device.
// Times are epoch milliseconds. A claim on its own never enables submission.
const unavailable = () => ({ error: 'pass_unavailable' });
const device = (id) => typeof id === 'string' && id.trim().length > 0;
const active = (pass, now) =>
  Number.isFinite(now) &&
  Number.isFinite(pass?.expiresAt) &&
  now < pass.expiresAt &&
  ['issued', 'claimed'].includes(pass.status);

export function claim(pass, deviceId, now) {
  if (!active(pass, now) || !device(deviceId)) return unavailable();
  const pending = new Set(pass.pending ?? []);
  // A replaced device must rejoin the pending queue just like a new device.
  if (deviceId !== pass.approved) pending.add(deviceId);
  return { ...pass, status: 'claimed', pending: [...pending] };
}
export function approveDevice(pass, deviceId, pinConfirmed = false) {
  if (pass?.pinRequired && pinConfirmed !== true) return unavailable();
  if (pass?.status !== 'claimed' || !device(deviceId) || !pass.pending?.includes(deviceId))
    return unavailable();
  return { ...pass, approved: deviceId, pending: pass.pending.filter((id) => id !== deviceId) };
}
export function revoke(pass) {
  if (pass?.status === 'revoked') return pass;
  if (!['issued', 'claimed'].includes(pass?.status)) return unavailable();
  return { ...pass, status: 'revoked', approved: null, pending: [] };
}
export function canSubmit(pass, deviceId, now) {
  return active(pass, now) &&
    pass.status === 'claimed' &&
    device(deviceId) &&
    pass.approved === deviceId
    ? { ok: true }
    : unavailable();
}
