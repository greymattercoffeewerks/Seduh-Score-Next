import { el } from '../dom.js';
import { judgeWord } from './words.js';
import { validateAnswers } from './sheetAnswers.js';
import { validateDefinition } from './sheetDefinition.js';
import './judgePhone.css';

function field(line, value, locked) {
  const attrs = {};
  if (line.required !== false) attrs.required = '';
  const className = 'field-input tap-target';
  let input;
  let hint = '';
  if (line.kind === 'points') {
    const { min, max, step } = line;
    input = el('input', { className, attrs: { ...attrs, type: 'number', min, max, step } });
    hint = ' (' + min + '–' + max + ', step ' + step + ')';
  } else if (line.kind === 'note') {
    input = el('textarea', { className, attrs: { ...attrs, maxlength: line.max_length, rows: 2 } });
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
      ...options.map((o) => el('option', { attrs: { value: o.key }, text: o.label })),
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
  function read() {
    if (input.validity.badInput) return NaN;
    if (input.value === '') return undefined;
    if (line.kind === 'points') return input.valueAsNumber;
    if (line.kind === 'flag') return input.value === 'true';
    return input.value;
  }
  return { line, input, label, read };
}

function subjectForm(subject, def, answers, status, onSubmit) {
  const locked = status === 'submitted';
  const state = el('span', {
    className: 'status',
    attrs: { 'data-state': locked ? 'done' : 'queued' },
    text: judgeWord(status),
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
      fields.map((f) => f.label),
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
    text: 'Submit',
    attrs: { type: 'submit' },
  });
  form.append(message, submit);
  form.oninput = (event) => {
    state.textContent = judgeWord('draft');
    message.textContent = '';
    event.target.removeAttribute('aria-invalid');
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const values = groups.map((fields) =>
      Object.fromEntries(
        fields.map((f) => [f.line.key, f.read()]).filter(([, v]) => v !== undefined),
      ),
    );
    const payload = cups === 1 ? values[0] : Object.fromEntries(values.map((v, i) => [i + 1, v]));
    const { problems } = validateAnswers(def, payload);
    let first;
    for (const [i, fields] of groups.entries()) {
      for (const { input, line } of fields) {
        const path = cups === 1 ? line.key : i + 1 + '.' + line.key;
        const issue = problems.find((p) => p.path === path);
        if (issue) {
          input.setAttribute('aria-invalid', 'true');
          first ??= { input, description: (cups > 1 ? 'Cup ' + (i + 1) + ' · ' : '') + line.label };
        } else input.removeAttribute('aria-invalid');
      }
    }
    if (first) {
      message.textContent = 'Check ' + first.description + ' before submitting.';
      first.input.focus();
      return;
    }
    // Only the caller can acknowledge submission by supplying a submitted model.
    onSubmit?.({ subjectKey: subject.key, answers: payload });
  };
  return form;
}

// One subject takes its own answers and state directly. With several subjects
// both fields are keyed by subject, as in the judge's own unit response.
export function judgePhone(
  { isTest, judgeName, roleLabel, unitTitle, subjects, definition, answers, status },
  { onSubmit } = {},
) {
  const root = el('section', { className: 'judge-phone' });
  if (isTest) root.append(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
  root.append(
    el('p', { className: 'judge-kicker', text: 'Your sheet' }),
    el('h2', { text: unitTitle }),
    el('p', { text: judgeName + ' · ' + roleLabel }),
  );
  if (!validateDefinition(definition).ok) {
    root.append(el('p', { attrs: { role: 'status' }, text: 'This sheet is unavailable.' }));
    return root;
  }
  for (const subject of subjects) {
    const own = subjects.length === 1 ? answers : answers?.[subject.key];
    const state = typeof status === 'string' ? status : status?.[subject.key];
    root.append(subjectForm(subject, definition, own, state ?? 'none', onSubmit));
  }
  return root;
}
