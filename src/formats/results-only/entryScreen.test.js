// @vitest-environment jsdom
import { it, expect, vi, beforeEach } from 'vitest';
import { renderResultsOnlyEntry } from './entryScreen.js';
import { CONSENT_SENTENCE } from './words.js';

let root, submit, send, consent, status;
const find = (selector) => root.querySelector(selector);
function fill(name, value) {
  const input = find('[name="' + name + '"]');
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}
function click(text) {
  [...root.querySelectorAll('button')].find((button) => button.textContent === text).click();
}
function valid() {
  fill('name', ' Open ');
  fill('place', '2');
  fill('competitor', ' Jo ');
  fill('country', 'bn');
}
beforeEach(() => {
  root = document.createElement('main');
  document.body.replaceChildren(root);
  submit = vi.fn().mockResolvedValue({ status: 'submitted', published: false });
  renderResultsOnlyEntry(root, { orgName: 'River Club', submit, now: '2027-01-17T00:00:00Z' });
  send = find('button[type=submit]');
  consent = find('[type=checkbox]');
  status = find('[role=status]');
});
it('labels every input, requires event name, valid placings and consent and announces in place', async () => {
  expect(send.disabled).toBe(true);
  for (const input of root.querySelectorAll('input,textarea'))
    expect(input.labels.length).toBeGreaterThan(0);
  expect(consent.labels[0].textContent).toBe(CONSENT_SENTENCE);
  valid();
  expect(send.disabled).toBe(true);
  consent.click();
  expect(send.disabled).toBe(false);
  fill('name', ' ');
  expect(send.disabled).toBe(true);
  fill('name', ' Open ');
  const bad = fill('place', '0');
  expect(send.disabled).toBe(true);
  expect(document.getElementById(bad.getAttribute('aria-describedby')).textContent).toMatch(/999/);
  send.click();
  expect(submit).not.toHaveBeenCalled();
  fill('place', '2');
  fill('event_date', '2027-01-16');
  fill('city', ' City ');
  fill('venue', 'Hall');
  fill('competition_name', 'Cup');
  const preview = find('article').textContent;
  expect(preview).toContain('Organiser-reported');
  expect(preview).toContain('Reported by River Club');
  expect(preview).not.toContain('Verified');
  send.click();
  send.click();
  expect(submit.mock.calls).toEqual([
    [
      {
        name: 'Open',
        event_date: '2027-01-16',
        city: 'City',
        venue: 'Hall',
        competition_name: 'Cup',
      },
      [{ place: 2, name: 'Jo', team: '', country: 'BN' }],
      true,
    ],
  ]);
  await Promise.resolve();
  expect(find('[role=status]')).toBe(status);
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.textContent).toBe('Submitted for review');
});
it('disables submission while adding or removing a required row', () => {
  valid();
  consent.click();
  click('Add row');
  expect(send.disabled).toBe(true);
  find('[aria-label="Remove row 2"]').click();
  expect(send.disabled).toBe(false);
  click('Remove');
  expect(send.disabled).toBe(true);
  expect(root.textContent).toContain('Add at least one placing');
});
it('preserves rows on invalid CSV and submits a valid replacement in place order', () => {
  valid();
  consent.click();
  fill('csv', 'name,place\nLee,2\n,1');
  click('Import CSV');
  expect(find('textarea').getAttribute('aria-invalid')).toBe('true');
  expect(root.textContent).toContain('Line 3');
  expect(find('[name=competitor]').value).toBe(' Jo ');
  expect(send.disabled).toBe(true);
  fill('csv', 'name,place\n Lee ,2\n=cmd,1');
  click('Import CSV');
  send.click();
  expect(submit.mock.calls[0][1]).toEqual([
    { place: 1, name: '=cmd', country: '', team: '' },
    { place: 2, name: 'Lee', country: '', team: '' },
  ]);
});
it('reads local CSV text only after selection and waits for import', async () => {
  valid();
  consent.click();
  const file = find('[type=file]');
  Object.defineProperty(file, 'files', { value: [{ text: async () => '1,Alex' }] });
  await file.onchange();
  expect(send.disabled).toBe(true);
  click('Import CSV');
  expect(find('[name=competitor]').value).toBe('Alex');
  expect(send.disabled).toBe(false);
});
it('renders markup as text and permits a retry without exposing raw errors', async () => {
  valid();
  consent.click();
  fill('competitor', '<img src=x onerror=alert(1)>');
  expect(find('article img')).toBeNull();
  expect(find('article').textContent).toContain('<img');
  submit.mockRejectedValueOnce({ hint: 'consent_required', message: 'private' });
  send.click();
  await Promise.resolve();
  expect(status.textContent).toContain('Confirm');
  expect(status.textContent).not.toContain('private');
  expect(send.disabled).toBe(false);
  send.click();
  await Promise.resolve();
  expect(find('[role=status]')).toBe(status);
  expect(status.textContent).toContain('Submitted');
});
it('offers the sample CSV as a download and refuses it unchanged on import', () => {
  const created = [];
  URL.createObjectURL = vi.fn((blob) => (created.push(blob), 'blob:sample'));
  URL.revokeObjectURL = vi.fn();
  const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  click('Download sample CSV');
  expect(created).toHaveLength(1);
  expect(created[0].type).toContain('text/csv');
  expect(clicked).toHaveBeenCalledOnce();
  clicked.mockRestore();
  fill('csv', 'Placing,Name,Team or cafe,Country\n1,EXAMPLE Replace with the winner,Cafe,BN');
  click('Import CSV');
  expect(root.textContent).toContain('This is an example row');
});
