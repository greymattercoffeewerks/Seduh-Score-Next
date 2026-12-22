import { it, expect, vi, afterEach } from 'vitest';
import { openJudgeDoor } from './judgeDoor.js';

const token = 'x'.repeat(43);
function setup() {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };
  const invoke = vi.fn().mockResolvedValue({ data: { ok: true } });
  return {
    invoke,
    store,
    open: (hash = '#/' + token) => openJudgeDoor({ functions: { invoke } }, hash, storage),
  };
}
afterEach(() => vi.restoreAllMocks());
it('keeps the same phone identity on rescan without storing or logging the pass', async () => {
  const logs = ['log', 'warn', 'error', 'info', 'debug'].map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
  const { open, invoke, store } = setup();
  const door = await open();
  await door.claim();
  const op = { operation_id: 'id', unit_id: 'round', subject_key: 'a', answers: { body: 5 } };
  await door.saveDraft({ ...op, client_seq: 1 });
  await door.submit(op);
  await door.reopen({
    seat: 1,
    subject_key: 'a',
    unit_id: 'round',
    reason: 'Correction',
    operation_id: 'op',
  });
  await (await open()).me();
  const calls = invoke.mock.calls.map(([fn, { body }]) => {
    expect(fn).toBe('judge-door');
    return body;
  });
  expect(calls.map((c) => c.action)).toEqual(['claim', 'save_draft', 'submit', 'reopen', 'me']);
  expect(calls[1]).toMatchObject({ ...op, client_seq: 1 });
  expect(calls[2]).toMatchObject(op);
  expect(calls[2]).not.toHaveProperty('client_seq');
  const secret = calls[0].device_secret;
  expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
  for (const call of calls) expect(call).toMatchObject({ token, device_secret: secret });
  expect(JSON.stringify([...store])).not.toContain(token);
  invoke.mockRejectedValueOnce(new Error(token + secret));
  await expect(door.me()).rejects.toMatchObject({
    code: 'offline',
    message: 'Not sent yet. Check your connection and retry.',
  });
  expect(logs.flatMap((log) => log.mock.calls)).toEqual([]);
});
it('rejects a malformed fragment without making a request', async () => {
  const { open, invoke } = setup();
  await expect(open('?token=' + token)).rejects.toMatchObject({ code: 'pass_unavailable' });
  expect(invoke).not.toHaveBeenCalled();
});
it.each([
  [401, 'expired', 'pass_unavailable'],
  [401, 'revoked', 'pass_unavailable'],
  [429, 'other', 'rate_limited'],
  [500, token, 'server_error'],
  ...[
    'device_not_approved',
    'grant_required',
    'already_submitted',
    'unit_not_open',
    'unit_confirmed',
    'reason_required',
    'unit_not_found',
    'subject_not_found',
    'seat_not_found',
    'sheet_not_found',
    'sheet_invalid',
    'bad_request',
    'too_large',
    'method_not_allowed',
    'not_all_in',
    'config_locked',
  ].map((code) => [400, code, code]),
])('maps %s %s to a safe refusal', async (status, error, code) => {
  const { open, invoke } = setup();
  const door = await open();
  invoke.mockResolvedValueOnce({
    error: { context: { status, json: async () => ({ error, message: token }) } },
  });
  await expect(door.me()).rejects.toMatchObject({
    code,
    message: expect.not.stringContaining(token),
  });
});
