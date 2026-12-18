// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { judgePhone } from './judgePhone.js';
import { def, answers } from './judging.fixture.js';

const model = {
  isTest: true,
  judgeName: '<b>Lee</b>',
  roleLabel: 'Judge',
  unitTitle: 'Practice',
  subjects: [{ key: 'a', label: 'A' }],
  definition: def,
  answers,
  status: 'draft',
};
afterEach(() => document.body.replaceChildren());
it('never changes the phone for another seat or overall progress', () => {
  const root = judgePhone(model);
  expect(root.textContent).toContain('TEST EVENT');
  expect(root.textContent).toContain('<b>Lee</b>');
  expect(root.querySelector('b')).toBeNull();
  const other = { seat: 9, name: 'Someone else', submitted: true, answers: { body: 99 } };
  const extra = judgePhone({
    ...model,
    rows: [other],
    seats: [other],
    otherSeats: [other],
    submittedSeats: [9],
    allIn: true,
    progress: { done: 9, total: 9 },
  });
  expect(extra.outerHTML).toBe(root.outerHTML);
  expect(extra.querySelector('input').value).toBe('5');
});
it('announces a missing field, focuses it, then hands back typed answers without acknowledging', () => {
  const onSubmit = vi.fn();
  const root = judgePhone(
    { ...model, isTest: false, answers: { ...answers, body: null }, status: 'none' },
    { onSubmit },
  );
  document.body.append(root);
  expect(root.textContent).not.toContain('TEST EVENT');
  expect(root.textContent).toContain('Not started');
  const controls = root.querySelectorAll('input,select,textarea');
  expect(controls).toHaveLength(4);
  for (const input of controls) expect(input.labels.length).toBe(1);
  const submit = root.querySelector('button');
  submit.click();
  expect(onSubmit).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(controls[0]);
  expect(root.querySelector('[aria-live="polite"]').textContent).toContain('Body');
  controls[0].value = '5';
  controls[0].dispatchEvent(new Event('input', { bubbles: true }));
  submit.click();
  expect(onSubmit).toHaveBeenCalledWith({ subjectKey: 'a', answers });
  expect(root.textContent).toContain('Draft');
  expect(root.textContent).not.toContain('Submitted');
});
it('keeps submitted subjects read-only and separates cups on the remaining subject', () => {
  const onSubmit = vi.fn();
  const pair = { 1: answers, 2: { ...answers, fault: true } };
  const root = judgePhone(
    {
      ...model,
      subjects: [...model.subjects, { key: 'b', label: 'B' }],
      definition: { ...def, cups: 2 },
      answers: { a: pair, b: pair },
      status: { a: 'submitted', b: 'draft' },
    },
    { onSubmit },
  );
  document.body.append(root);
  const [locked, editable] = root.querySelectorAll('form');
  expect(locked.textContent).toContain('Submitted');
  expect(locked.querySelector('button')).toBeNull();
  expect(locked.querySelectorAll(':disabled')).toHaveLength(8);
  editable.querySelector('button').click();
  expect(onSubmit).toHaveBeenCalledWith({ subjectKey: 'b', answers: pair });
});
