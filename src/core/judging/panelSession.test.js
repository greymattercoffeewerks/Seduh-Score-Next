// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { mountOrganiserPanel } from './panelSession.js';

const root = document.createElement('main');
const pass = {
  pass_id: 'p',
  seat: 1,
  judge_name: 'Lee',
  role_key: 'head',
  status: 'claimed',
  device_id: 'd',
  device_state: 'pending',
  device_label: 'Phone 123456',
};
const token = 'b'.repeat(43);
const find = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent === text);
const wait = () =>
  vi.waitFor(() => expect(root.textContent).not.toContain('Updating…'), { interval: 2 });
async function setup(rows = [pass], complete = false) {
  document.body.append(root);
  let grant = null;
  const rpc = vi.fn(async (name) => {
    if (name === 'judge_list_passes')
      return {
        data: {
          rows: rows.map((r) =>
            r.role_key === 'head' ? { ...r, reopen_grant_id: grant ?? r.reopen_grant_id } : r,
          ),
        },
      };
    if (name === 'judge_progress')
      return {
        data: {
          done: complete ? 1 : 0,
          total: 1,
          complete,
          seats: [{ seat: 1, submitted: complete, points: 958 }],
          answers: 'private',
        },
      };
    if (name === 'judge_issue_pass') return { data: { pass_id: 'new', token } };
    if (name === 'judge_reprint_pass') return { data: { pass_id: 'p', token } };
    if (name === 'judge_grant_head_reopen') {
      grant = 'grant';
      return { data: { grant_id: 'grant' } };
    }
    if (name === 'judge_revoke_head_reopen') grant = null;
    return { data: { ok: true } };
  });
  await mountOrganiserPanel(root, {
    orgId: 'o',
    eventId: 'e',
    unitId: 'u',
    roles: ['judge', 'head'],
    client: { rpc },
    pinRequired: true,
    isTest: true,
  });
  return rpc;
}
afterEach(() => {
  root.remove();
  localStorage.clear();
  vi.restoreAllMocks();
});
it.each([false, true])(
  'renders only server progress and never points (complete %s)',
  async (complete) => {
    const rpc = await setup([{ ...pass, answers: { body: 958 } }], complete);
    expect(rpc.mock.calls).toEqual([
      ['judge_list_passes', { p_org_id: 'o', p_event_id: 'e' }],
      ['judge_progress', { p_org_id: 'o', p_unit_id: 'u' }],
    ]);
    expect(root.textContent).toContain(complete ? 'All judges submitted' : 'Submitted 0 of 1');
    expect(root.innerHTML).not.toMatch(/958|private/);
    expect(root.querySelectorAll('.is-test-banner')).toHaveLength(1);
  },
);
it('ties approval to the named pending phone and explicit PIN confirmation', async () => {
  const rpc = await setup();
  expect(root.textContent).toContain('Phone 123456');
  expect(find('Approve device').disabled).toBe(true);
  root.querySelector('[type=checkbox]').click();
  find('Approve device').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith('judge_approve_device', {
    p_org_id: 'o',
    p_device_id: 'd',
    p_pass_id: 'p',
    p_pin_confirmed: true,
    p_operation_id: expect.any(String),
  });
});
it('asks before revoking and sends the pass id only after confirmation', async () => {
  const rpc = await setup();
  find('Revoke pass').click();
  expect(rpc).toHaveBeenCalledTimes(2);
  root.querySelector('[data-feedback-action=confirm]').click();
  await vi.waitFor(() =>
    expect(rpc).toHaveBeenCalledWith('judge_revoke_pass', {
      p_org_id: 'o',
      p_pass_id: 'p',
      p_operation_id: expect.any(String),
    }),
  );
});
it('grants and revokes early access for the head using the grant id the list returns', async () => {
  const rpc = await setup();
  find('Grant early access').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith('judge_grant_head_reopen', {
    p_org_id: 'o',
    p_pass_id: 'p',
    p_operation_id: expect.any(String),
    p_reason: null,
  });
  find('Revoke early access').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith('judge_revoke_head_reopen', {
    p_org_id: 'o',
    p_grant_id: 'grant',
    p_operation_id: expect.any(String),
  });
});
it('limits seats and head roles and copies a one-time fragment without exposing it in page text', async () => {
  const rpc = await setup();
  const writeText = vi.fn();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  const { judge, seat, position } = root.querySelector('form').elements;
  expect(seat.options).toHaveLength(8);
  expect(position.options).toHaveLength(1);
  judge.value = 'Ari';
  find('Issue pass').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith('judge_issue_pass', {
    p_org_id: 'o',
    p_event_id: 'e',
    p_operation_id: expect.any(String),
    p_seat: 2,
    p_role: 'judge',
    p_judge_name: 'Ari',
    p_judge_ref: null,
  });
  expect(root.querySelector('.qr-block')).toBeTruthy();
  expect(root.outerHTML).not.toContain(token);
  expect(JSON.stringify(localStorage)).not.toContain(token);
  find('Copy pass link').click();
  expect(writeText).toHaveBeenCalledWith(location.origin + '/judge/#/' + token);
  find('Dismiss pass').click();
  expect(root.querySelector('.qr-block')).toBeNull();
});
it('offers no tenth seat', async () => {
  await setup(Array.from({ length: 9 }, (_, i) => ({ ...pass, seat: i + 1, role_key: 'judge' })));
  expect(find('Issue pass')).toBeUndefined();
  expect(find('Grant early access')).toBeUndefined();
});
it('requires a fresh roster after a lost issue response', async () => {
  const rpc = await setup([]);
  root.querySelector('[name=judge]').value = 'Lee';
  rpc.mockRejectedValueOnce(new Error(token));
  find('Issue pass').click();
  await wait();
  expect(root.textContent).not.toContain(token);
  expect(find('Issue pass')).toBeUndefined();
  find('Refresh panel').click();
  await wait();
  expect(find('Issue pass')).toBeTruthy();
});
it('revokes an early-access grant that another browser made, from the listed id', async () => {
  const rpc = await setup([{ ...pass, reopen_grant_id: 'theirs' }]);
  find('Revoke early access').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith('judge_revoke_head_reopen', {
    p_org_id: 'o',
    p_grant_id: 'theirs',
    p_operation_id: expect.any(String),
  });
  expect(localStorage.length).toBe(0);
});
it('approves a replacement phone that waits beside the approved one', async () => {
  const rpc = await setup([
    {
      ...pass,
      device_state: 'approved',
      pending_device_id: 'new-d',
      pending_device_label: 'Phone 654321',
    },
  ]);
  expect(root.textContent).toContain('Phone 654321');
  const pin = root.querySelector('.judge-pin input');
  pin.checked = true;
  pin.dispatchEvent(new Event('change'));
  find('Approve device').click();
  await wait();
  expect(rpc).toHaveBeenCalledWith(
    'judge_approve_device',
    expect.objectContaining({ p_pass_id: 'p', p_device_id: 'new-d' }),
  );
});
it('reprints a pass after a confirmation and shows the new link once, never in text', async () => {
  const rpc = await setup([{ ...pass, device_state: 'approved' }]);
  find('Reprint pass').click();
  root.querySelector('[data-feedback-action=confirm]').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Pass reprinted'), { interval: 2 });
  expect(rpc).toHaveBeenCalledWith('judge_reprint_pass', {
    p_org_id: 'o',
    p_pass_id: 'p',
    p_operation_id: expect.any(String),
  });
  expect(root.textContent).toContain('Pass reprinted');
  expect(root.textContent).not.toContain(token);
  expect(root.outerHTML).not.toContain(token);
  expect(localStorage.length).toBe(0);
});
it('does not reprint when the confirmation is cancelled', async () => {
  const rpc = await setup([{ ...pass, device_state: 'approved' }]);
  find('Reprint pass').click();
  root.querySelector('[data-feedback-action=cancel]').click();
  await Promise.resolve();
  expect(rpc.mock.calls.some(([name]) => name === 'judge_reprint_pass')).toBe(false);
});
