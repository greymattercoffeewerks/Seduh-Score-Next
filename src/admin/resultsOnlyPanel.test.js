import { expect, it, vi } from 'vitest';
import { mountResultsOnlyPanel } from './resultsOnlyPanel.js';
import { PANELS } from './panels.js';

const row = {
  submission_id: 'sub',
  org_name: 'Coffee club',
  event_name: 'Local Cup',
  event_date: '2026-12-19',
  submitted_at: '2026-12-20 09:08:07.123456+08',
  status: 'submitted',
  placings: [{ place: 1, name: 'Jo <img>', team: 'Cafe', country: 'BN', email: 'private' }],
};
function setup(...responses) {
  const host = document.createElement('div');
  const callAdmin = vi.fn(async () => responses.shift());
  const handle = mountResultsOnlyPanel(host, { callAdmin });
  const click = (label) =>
    [...host.querySelectorAll('button')].find((b) => b.textContent === label).click();
  return { host, callAdmin, click, handle };
}
async function open(response, refresh = { data: [] }) {
  const ctx = setup({ data: [row] }, response, refresh);
  await vi.waitFor(() => expect(ctx.host.textContent).toContain('Review results'));
  ctx.click('Review results');
  return ctx;
}
it('registers an isolated pending list and renders an empty queue', async () => {
  expect(PANELS.find((p) => p.route === 'results-review').mount).toBe(mountResultsOnlyPanel);
  const { host, callAdmin } = setup({ data: [] });
  await vi.waitFor(() => expect(host.textContent).toContain('No results are waiting'));
  expect(callAdmin).toHaveBeenCalledWith('admin_list_results_only', { p_status: 'submitted' });
});
it('keeps names in the detail only and renders public fields as text', async () => {
  const { host, click } = setup({ data: [row] });
  await vi.waitFor(() => expect(host.textContent).toContain('Review results'));
  for (const value of [
    row.org_name,
    row.event_name,
    row.event_date,
    '20 Dec 2026, 01:08 UTC',
    '1 placing',
  ])
    expect(host.textContent).toContain(value);
  expect(host.textContent).not.toContain('Jo');
  // the exact timestamp (microseconds) is kept for the stale check, never shown
  expect(host.textContent).not.toContain('123456');
  click('Review results');
  for (const value of ['Organiser-reported', 'Jo <img>', 'Cafe', 'BN'])
    expect(host.textContent).toContain(value);
  expect(host.textContent).not.toContain('private');
  expect(host.querySelector('img')).toBeNull();
});
it.each(['approve', 'reject'])(
  'sends %s with the exact timestamp and reloads pending results',
  async (decision) => {
    const { host, click, callAdmin } = await open({ data: {} });
    if (decision === 'approve') click('Approve');
    else {
      click('Reject');
      click('Confirm rejection');
      expect(callAdmin).toHaveBeenCalledTimes(1);
      const input = host.querySelector('input');
      input.value = ' Check name ';
      input.dispatchEvent(new Event('input'));
      click('Confirm rejection');
    }
    expect(callAdmin).toHaveBeenNthCalledWith(2, 'admin_review_results_only', {
      p_submission_id: 'sub',
      p_decision: decision,
      p_note: decision === 'approve' ? null : 'Check name',
      p_expected_submitted_at: row.submitted_at,
    });
    await vi.waitFor(() => expect(host.textContent).toContain('No results are waiting'));
    expect(callAdmin).toHaveBeenCalledTimes(3);
  },
);
it('requires another decision on the refreshed version after submission_changed', async () => {
  const changed = { ...row, event_name: 'New Cup', submitted_at: '2026-12-20 09:08:07.123457+08' };
  const { host, click, callAdmin } = await open(
    { error: { hint: 'submission_changed' } },
    { data: [changed] },
  );
  const region = host.querySelector('[aria-live=polite]');
  click('Approve');
  await vi.waitFor(() => expect(host.textContent).toContain('New Cup'));
  expect(region.textContent).toBe(
    'That submission was changed after you opened it. Open it again and review the new version.',
  );
  expect(host.textContent).not.toContain('Local Cup');
  expect(callAdmin).toHaveBeenCalledTimes(3);
  callAdmin.mockResolvedValue({ data: [] });
  click('Approve');
  expect(callAdmin).toHaveBeenNthCalledWith(
    4,
    'admin_review_results_only',
    expect.objectContaining({ p_expected_submitted_at: changed.submitted_at }),
  );
});
it.each([
  ['already_reviewed', 'already reviewed'],
  ['submission_not_found', 'no longer exists'],
])('clears stale details for %s', async (hint, words) => {
  const { host, click } = await open({ error: { hint } });
  click('Approve');
  await vi.waitFor(() => expect(host.textContent).toContain(words));
  expect(host.textContent).not.toContain('Jo');
});
it('ignores responses after leaving the panel', async () => {
  const { host, handle } = setup({ data: [row] });
  handle.unmount();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(host.textContent).toBe('');
});
