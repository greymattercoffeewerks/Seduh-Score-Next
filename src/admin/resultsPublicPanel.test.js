// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { mountResultsPublicPanel } from './resultsPublicPanel.js';
import { PANELS } from './panels.js';

const row = {
  id: 'sub',
  created_at: '2026-12-24T03:00:00+00:00',
  created_at_exact: '2026-12-24 03:00:00.123456+00',
  sender_name: 'Sam <b>Sender</b>',
  sender_email: 'sam@gmail.com',
  email_domain: 'gmail.com',
  free_email: true,
  organiser_name: 'Sample Collective',
  proof_url: 'https://example.test/e',
  event_name: 'Sample Cup',
  event_date: '2026-12-19',
  competition_name: null,
  venue: null,
  city: null,
  earlier_approved: 0,
  earlier_rejected: 1,
  same_event_elsewhere: 1,
  same_source_week: 1,
  placings: [{ place: 1, name: '<img src=x onerror=alert(1)>', team: 'Cafe', country: 'BN' }],
};
function setup(...replies) {
  const host = document.createElement('div');
  const callAdmin = vi.fn(async () => replies.shift());
  const callFunction = vi.fn(async () => ({ data: { ok: true, sent: true } }));
  mountResultsPublicPanel(host, { callAdmin, callFunction });
  const click = (label) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === label).click();
  return { host, callAdmin, callFunction, click };
}
const open = async (...more) => {
  const ctx = setup({ data: [row] }, ...more);
  await vi.waitFor(() => expect(ctx.host.textContent).toContain('Sample Collective'));
  ctx.click('Review');
  return ctx;
};

it('is registered under Oversight and asks for the pending list', async () => {
  expect(PANELS.find((p) => p.route === 'results-public').mount).toBe(mountResultsPublicPanel);
  const { host, callAdmin } = setup({ data: [] });
  await vi.waitFor(() => expect(host.textContent).toContain('Nothing is waiting'));
  expect(callAdmin).toHaveBeenCalledWith('admin_list_results_public', { p_status: 'pending' });
});

it('shows what the sender typed as plain text and lists the organiser checks', async () => {
  const { host } = await open();
  expect(host.querySelector('img')).toBeNull();
  expect(host.querySelector('b')?.textContent).not.toBe('Sender');
  expect(host.textContent).toContain('<img src=x onerror=alert(1)>');
  expect(host.textContent).toContain('Free email address');
  expect(host.textContent).toContain('1 earlier submission from this sender rejected');
  expect(host.textContent).toContain('same event and date');
});

it('keeps Approve off until the owner says how they checked, then sends the exact timestamp and method', async () => {
  const { host, click, callFunction } = await open({ data: [] });
  const approve = [...host.querySelectorAll('button')].find((b) =>
    b.textContent.startsWith('Approve'),
  );
  expect(approve.disabled).toBe(true);
  const select = host.querySelector('select');
  select.value = 'found_on_group_page';
  select.dispatchEvent(new Event('change'));
  expect(approve.disabled).toBe(false);
  click(approve.textContent);
  await vi.waitFor(() => expect(callFunction).toHaveBeenCalled());
  expect(callFunction).toHaveBeenCalledWith('results-submit', {
    action: 'approve',
    id: 'sub',
    created_at_exact: row.created_at_exact,
    check_method: 'found_on_group_page',
    note: null,
  });
});

it('requires a reason to reject and reopens the row when it changed after being opened', async () => {
  const { host, click, callFunction } = await open({ data: [row] });
  callFunction.mockResolvedValueOnce({ error: { hint: 'submission_changed' } });
  click('Reject');
  const input = host.querySelector('input');
  const confirm = [...host.querySelectorAll('button')].find(
    (b) => b.textContent === 'Confirm rejection',
  );
  expect(confirm.disabled).toBe(true);
  input.value = 'Could not confirm';
  input.dispatchEvent(new Event('input'));
  confirm.click();
  await vi.waitFor(() => expect(callFunction).toHaveBeenCalled());
  expect(callFunction.mock.calls[0][1]).toMatchObject({
    action: 'reject',
    note: 'Could not confirm',
    check_method: null,
  });
  await vi.waitFor(() => expect(host.textContent).toContain('Is this the organiser?'));
});
