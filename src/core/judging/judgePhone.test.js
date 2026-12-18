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
it('links a cup 2 off-step error only to its input and blocks submission', () => {
  const onSubmit = vi.fn();
  const root = judgePhone(
    {
      ...model,
      definition: { ...def, cups: 2 },
      answers: { 1: answers, 2: { ...answers, body: 2 } },
    },
    { onSubmit },
  );
  document.body.append(root);
  root.querySelector('button').click();
  const [one, two] = root.querySelectorAll('input');
  expect(onSubmit).not.toHaveBeenCalled();
  expect(one.hasAttribute('aria-invalid')).toBe(false);
  expect(two.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(two.getAttribute('aria-describedby')).textContent).toContain(
    'Cup 2',
  );
});
it('renders native controls for every line kind', () => {
  const root = judgePhone(model);
  expect(root.querySelector('input')).toMatchObject({
    type: 'number',
    min: '1',
    max: '7',
    step: '2',
  });
  expect(root.querySelector('textarea').hasAttribute('maxlength')).toBe(true);
  const [choice, flag] = root.querySelectorAll('select');
  const labels = (input) => Array.from(input.options, (o) => o.text).slice(1);
  expect(labels(choice)).toEqual(['Short', 'Long']);
  expect(labels(flag)).toEqual(['Yes', 'No']);
});
it('limits notes by code point, omits untouched fields and preserves an edited empty note', () => {
  const onSubmit = vi.fn();
  const root = judgePhone(
    {
      ...model,
      answers: {},
      definition: { ...def, lines: [{ ...def.lines[3], required: false, max_length: 2 }] },
    },
    { onSubmit },
  );
  document.body.append(root);
  const note = root.querySelector('textarea'),
    button = root.querySelector('button');
  expect(note.maxLength).toBeGreaterThanOrEqual(4);
  button.click();
  expect(onSubmit.mock.calls[0][0].answers).toEqual({});
  for (const value of ['🙂🙂a', '']) {
    note.value = value;
    note.dispatchEvent(new Event('input', { bubbles: true }));
    button.click();
    expect(onSubmit.mock.calls.at(-1)[0].answers).toEqual({ comment: value === '' ? '' : '🙂🙂' });
  }
});
it('treats titles, names, roles, subject, line and option labels as text', () => {
  const probe = '<img src=x onerror=alert(1)>';
  const lines = def.lines.map((line) => ({
    ...line,
    label: probe,
    options: line.options?.map((o) => ({ ...o, label: probe })),
  }));
  const root = judgePhone({
    ...model,
    judgeName: probe,
    roleLabel: probe,
    unitTitle: probe,
    subjects: [{ key: 'a', label: probe }],
    definition: { ...def, lines },
    answers: { ...answers, comment: probe },
  });
  expect(root.querySelector('img')).toBeNull();
  expect(root.textContent.split(probe).length - 1).toBe(10);
  expect(root.querySelector('textarea').value).toBe(probe);
});
it('blocks double submission until the callback settles', async () => {
  let done;
  const pending = new Promise((resolve) => {
    done = resolve;
  });
  const onSubmit = vi.fn(() => pending);
  const root = judgePhone(model, { onSubmit });
  document.body.append(root);
  const button = root.querySelector('button');
  button.click();
  expect(button.disabled).toBe(true);
  button.click();
  expect(onSubmit).toHaveBeenCalledTimes(1);
  done();
  await pending;
  expect(button.disabled).toBe(false);
});
it('explains when the unit has no subjects', () => {
  expect(judgePhone({ ...model, subjects: [] }).textContent).toContain('No sheet is open yet');
});
it('restores submission after a failed callback without displaying the exception', async () => {
  const root = judgePhone(model, {
    onSubmit: async () => {
      throw new Error('internal');
    },
  });
  document.body.append(root);
  const button = root.querySelector('button');
  button.click();
  await Promise.resolve();
  expect(button.disabled).toBe(false);
  expect(root.textContent).toContain('Please try again');
  expect(root.textContent).not.toContain('internal');
});
