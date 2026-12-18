import { it, expect } from 'vitest';
import { claim, approveDevice, revoke, canSubmit } from './pass.js';
const issued = Object.freeze({ status: 'issued', expiresAt: 20 });
const denied = { error: 'pass_unavailable' };
it('requires approval on first claim and replaces the approved device only on approval', () => {
  const pending = claim(issued, 'a', 1);
  expect(pending.status).toBe('claimed');
  expect(canSubmit(pending, 'a', 2)).toEqual(denied);
  expect(approveDevice(pending, 'b')).toEqual(denied);
  const first = approveDevice(pending, 'a');
  Object.freeze(first.pending);
  const both = claim(Object.freeze(first), 'b', 3);
  expect(claim(both, 'b', 4).pending).toEqual(['b']);
  expect(canSubmit(both, 'b', 4)).toEqual(denied);
  expect(canSubmit(both, 'a', 4)).toEqual({ ok: true });
  const replaced = approveDevice(both, 'b');
  expect(canSubmit(replaced, 'a', 5)).toEqual(denied);
  expect(canSubmit(replaced, 'b', 5)).toEqual({ ok: true });
  expect(canSubmit(first, 'a', 5)).toEqual({ ok: true });
  expect(both.pending).toEqual(['b']);
  expect(issued.status).toBe('issued');
});
it('gives the same refusal for revoked, expired, unclaimed and unknown passes', () => {
  const pass = approveDevice(claim(issued, 'a', 1), 'a');
  const revoked = revoke(Object.freeze(pass));
  expect(revoked.status).toBe('revoked');
  expect(canSubmit(pass, 'a', 19)).toEqual({ ok: true });
  for (const result of [
    claim(revoked, 'a', 2),
    approveDevice(revoked, 'a'),
    canSubmit(revoked, 'a', 2),
    claim(issued, 'a', 20),
    canSubmit(pass, 'a', 20),
    canSubmit(pass, 'a', 21),
    canSubmit(issued, 'a', 1),
    canSubmit(null, 'a', 1),
    claim(issued, '', 1),
  ])
    expect(result).toEqual(denied);
});
it('requires PIN confirmation and puts a returning dropped device back in pending', () => {
  const a = claim({ ...issued, pinRequired: true }, 'a', 1);
  expect(approveDevice(a, 'a', false)).toEqual(denied);
  expect(approveDevice(a, 'a')).toEqual(denied);
  const first = approveDevice(a, 'a', true);
  const second = approveDevice(claim(first, 'b', 2), 'b', true);
  const retry = claim(second, 'a', 3);
  expect(retry.pending).toEqual(['a']);
  expect(canSubmit(retry, 'a', 4)).toEqual(denied);
  expect(canSubmit(retry, 'b', 4)).toEqual({ ok: true });
  expect(canSubmit(approveDevice(retry, 'a', true), 'a', 5)).toEqual({ ok: true });
});
it('repeated revocation preserves the revoked pass', () => {
  const revoked = revoke(issued);
  expect(revoke(revoked)).toBe(revoked);
});
