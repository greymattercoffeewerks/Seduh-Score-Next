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
    points: 88,
    rows: [{ ...clean.rows[0], points: 88, total: 88, answers: { body: 8 } }],
  });
  expect(root.textContent).toContain('TEST EVENT');
  expect(root.textContent).toContain(allIn ? 'All judges submitted' : '0 of 1');
  expect(root.outerHTML).not.toContain('8');
  expect(root.outerHTML).toBe(organiserPanel(clean).outerHTML);
});
it('requests approval or revocation by seat only and hides inactive actions', () => {
  const onApprove = vi.fn(),
    onRevoke = vi.fn();
  const root = organiserPanel(
    { isTest: false, rows: [row, { ...row, seat: 2, passState: 'revoked' }], allIn: false },
    { onApprove, onRevoke },
  );
  expect(root.textContent).not.toContain('TEST EVENT');
  const buttons = root.querySelectorAll('button');
  expect(buttons).toHaveLength(2);
  buttons[0].click();
  buttons[1].click();
  expect(onApprove.mock.calls).toEqual([[1]]);
  expect(onRevoke.mock.calls).toEqual([[1]]);
});
