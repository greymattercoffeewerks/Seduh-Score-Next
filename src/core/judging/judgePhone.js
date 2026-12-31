import { el } from '../dom.js';
import { judgeWord } from './words.js';
import { validateAnswers } from './sheetAnswers.js';
import { validateDefinition } from './sheetDefinition.js';
import './judgePhone.css';

let errorId = 0;

function field(line, value, locked) {
  const attrs = {};
  if (line.required !== false) attrs.required = '';
  const className = 'field-input tap-target';
  let touched = value != null;
  let input;
  let hint = '';
  if (line.kind === 'points') {
    const { min, max, step } = line;
    input = el('input', { className, attrs: { ...attrs, type: 'number', min, max, step } });
    hint = ' (' + min + '–' + max + ', step ' + step + ')';
  } else if (line.kind === 'note') {
    input = el('textarea', {
      className,
      attrs: { ...attrs, maxlength: 2 * line.max_length, rows: 2 },
    });
    hint = ' (up to ' + line.max_length + ' characters)';
  } else {
    const options =
      line.kind === 'flag'
        ? [
            { key: 'true', label: 'Yes' },
            { key: 'false', label: 'No' },
          ]
        : line.options;
    input = el('select', { className, attrs }, [
      el('option', { attrs: { value: '' }, text: 'Choose an answer' }),
      ...options.map((o) =>
        el('option', {
          attrs: { value: o.key },
          text: typeof o.label === 'string' ? o.label : o.key,
        }),
      ),
    ]);
  }
  input.disabled = locked;
  input.value = value ?? '';
  const label = el('label', { className: 'form-field' }, [
    el('span', {
      className: 'form-field-label',
      text: line.label + hint + (line.required === false ? ' · Optional' : ''),
    }),
    input,
  ]);
  const error = el('span', { className: 'judge-error', attrs: { 'aria-live': 'polite' } });
  function setError(message) {
    if (message) {
      if (!error.id) error.id = 'judge-error-' + ++errorId;
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', error.id);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
    error.textContent = message;
  }
  input.oninput = () => {
    touched = true;
    setError('');
    // HTML maxlength counts UTF-16 units. Allow two per code point, then
    // enforce the database limit without splitting surrogate pairs.
    if (line.kind === 'note') {
      const chars = [...input.value];
      if (chars.length > line.max_length) input.value = chars.slice(0, line.max_length).join('');
    }
  };
  function read() {
    if (line.kind === 'note') return touched || input.value !== '' ? input.value : undefined;
    if (input.validity.badInput) return NaN;
    if (input.value === '') return undefined;
    if (line.kind === 'points') return input.valueAsNumber;
    if (line.kind === 'flag') return input.value === 'true';
    return input.value;
  }
  return { line, input, label, read, error, setError };
}

function subjectForm(subject, def, answers, status, { onSubmit, onDraft, onSave }) {
  const locked = ['submitted', 'locked', 'pending'].includes(status);
  const state = el('span', {
    className: 'status',
    attrs: { 'data-state': status === 'submitted' ? 'done' : 'queued' },
    text:
      status === 'locked' ? 'Locked' : status === 'pending' ? 'Not sent yet' : judgeWord(status),
  });
  const form = el('form', { className: 'card judge-sheet', attrs: { novalidate: '' } }, [
    el('header', {}, [el('h3', { text: subject.label }), state]),
  ]);
  const cups = def.cups ?? 1;
  const groups = Array.from({ length: cups }, (_, index) => {
    const cup = index + 1;
    const values = cups === 1 ? answers : answers?.[cup];
    const fields = def.lines.map((line) =>
      field(line, values && Object.hasOwn(values, line.key) ? values[line.key] : undefined, locked),
    );
    const group = el(
      'fieldset',
      {},
      fields.flatMap((f) => [f.label, f.error]),
    );
    if (cups > 1) group.prepend(el('legend', { text: 'Cup ' + cup }));
    form.append(group);
    return fields;
  });
  form.onsubmit = (event) => event.preventDefault();
  if (locked) return form;
  const message = el('p', {
    className: 'judge-error',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const submit = el('button', {
    className: 'btn btn-primary tap-target',
    text: 'Send my scores',
    attrs: { type: 'submit' },
  });
  function readAnswers() {
    const values = groups.map((fields) =>
      Object.fromEntries(
        fields.map((f) => [f.line.key, f.read()]).filter(([, v]) => v !== undefined),
      ),
    );
    return cups === 1 ? values[0] : Object.fromEntries(values.map((v, i) => [i + 1, v]));
  }
  if (onSave) {
    const save = el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Save draft',
      attrs: { type: 'button' },
    });
    save.onclick = () => onSave({ subjectKey: subject.key, answers: readAnswers() });
    form.append(save);
  }
  form.append(message, submit);
  form.oninput = () => {
    state.textContent = judgeWord('draft');
    onDraft?.({ subjectKey: subject.key, answers: readAnswers() });
    message.textContent = '';
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const payload = readAnswers();
    const { problems } = validateAnswers(def, payload);
    let first;
    for (const [i, fields] of groups.entries()) {
      for (const { input, line, setError } of fields) {
        const invalid = problems.some((p) => p.path === i + 1 + '.' + line.key);
        const prefix = cups > 1 ? 'Cup ' + (i + 1) + ' · ' : '';
        setError(invalid ? 'Check ' + prefix + line.label + ' before submitting.' : '');
        if (invalid) first ??= input;
      }
    }
    if (first) {
      first.focus();
      return;
    }
    // Only a submitted model acknowledges the sheet.
    submit.disabled = true;
    message.textContent = '';
    try {
      const pending = onSubmit?.({ subjectKey: subject.key, answers: payload });
      if (pending?.then) await pending;
    } catch {
      message.textContent = 'Submission failed. Please try again.';
    } finally {
      submit.disabled = false;
    }
  };
  return form;
}

// One subject takes its own answers and state directly. With several subjects
// both fields are keyed by subject, as in the judge's own unit response.
export function judgePhone(
  { isTest, judgeName, roleLabel, unitTitle, subjects, definition, answers, status },
  actions = {},
) {
  const root = el('section', { className: 'judge-phone' });
  if (isTest) root.append(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
  root.append(
    el('p', { className: 'judge-kicker', text: 'Your sheet' }),
    el('h2', { text: unitTitle }),
    el('p', { text: judgeName + ' · ' + roleLabel }),
  );
  if (!subjects.length) {
    root.append(el('p', { attrs: { role: 'status' }, text: 'No sheet is open yet' }));
    return root;
  }
  if (!validateDefinition(definition).ok) {
    root.append(el('p', { attrs: { role: 'status' }, text: 'This sheet is unavailable.' }));
    return root;
  }
  for (const subject of subjects) {
    const own = subjects.length === 1 ? answers : answers?.[subject.key];
    const state = typeof status === 'string' ? status : status?.[subject.key];
    root.append(subjectForm(subject, definition, own, state ?? 'none', actions));
  }
  return root;
}
