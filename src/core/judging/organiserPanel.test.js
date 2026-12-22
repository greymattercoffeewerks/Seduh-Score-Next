// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { organiserPanel } from './organiserPanel.js';
const row = {
  seat: 1,
  name: 'Lee',
  roleLabel: 'Judge',
  passState: 'claimed',
  deviceState: 'pending',
  submitted: false,
};
it.each([false, true])('exposes status only, including when allIn is %s', (allIn) => {
  const clean = { isTest: true, rows: [{ ...row, submitted: allIn }], allIn };
  const root = organiserPanel({
    ...clean,
    points: 73,
    rows: [{ ...clean.rows[0], points: 73, total: 73, answers: { body: 9 } }],
  });
  expect(root.textContent).toContain('TEST EVENT');
  expect(root.textContent).toContain(allIn ? 'All judges submitted' : 'Submitted 0 of 1');
  expect(root.outerHTML).not.toMatch(/73|9/);
  expect(root.outerHTML).toBe(organiserPanel(clean).outerHTML);
});
it('requests approval or revocation by seat only and hides inactive actions', async () => {
  const onApprove = vi.fn(),
    onRevoke = vi.fn();
  const root = organiserPanel(
    { isTest: false, rows: [row, { ...row, seat: 2, passState: 'revoked' }], allIn: false },
    { onApprove, onRevoke },
  );
  expect(root.textContent).not.toContain('TEST EVENT');
  document.body.append(root);
  const buttons = root.querySelectorAll('button');
  expect(buttons).toHaveLength(2);
  buttons[0].click();
  buttons[1].click();
  expect(onRevoke).not.toHaveBeenCalled();
  root.querySelector('[data-feedback-action=cancel]').click();
  await Promise.resolve();
  expect(onRevoke).not.toHaveBeenCalled();
  buttons[1].click();
  root.querySelector('[data-feedback-action=confirm]').click();
  await Promise.resolve();
  root.remove();
  expect(onApprove.mock.calls).toEqual([[1]]);
  expect(onRevoke.mock.calls).toEqual([[1]]);
});
it.each([
  ['issued', 'pending', 1],
  ['claimed', 'approved', 1],
  ['expired', 'pending', 0],
  ['revoked', 'pending', 0],
])('hides approval for %s with %s device', (passState, deviceState, count) => {
  const root = organiserPanel({ rows: [{ ...row, passState, deviceState }] });
  expect(root.textContent).not.toContain('Approve device');
  expect(root.querySelectorAll('button')).toHaveLength(count);
});
it('renders names and roles literally', () => {
  const probe = '<img src=x onerror=alert(1)>';
  const root = organiserPanel({ rows: [{ ...row, name: probe, roleLabel: probe }] });
  expect(root.textContent.split(probe)).toHaveLength(3);
  expect(root.querySelector('img')).toBeNull();
});
it('explains an empty panel', () => {
  expect(organiserPanel({ rows: [] }).textContent).toContain(
    'No judges have been issued a pass yet',
  );
});
it('offers a reprint only to a handler, only for a live pass, by seat only, after a confirmation', async () => {
  expect(organiserPanel({ isTest: false, rows: [row], allIn: false }).textContent).not.toContain(
    'Reprint pass',
  );
  const onReprint = vi.fn();
  const root = organiserPanel(
    { isTest: false, rows: [row, { ...row, seat: 2, passState: 'revoked' }], allIn: false },
    { onReprint },
  );
  document.body.append(root);
  const reprints = [...root.querySelectorAll('button')].filter(
    (b) => b.textContent === 'Reprint pass',
  );
  expect(reprints).toHaveLength(1);
  reprints[0].click();
  expect(onReprint).not.toHaveBeenCalled();
  root.querySelector('[data-feedback-action=confirm]').click();
  await Promise.resolve();
  root.remove();
  expect(onReprint.mock.calls).toEqual([[1]]);
});
