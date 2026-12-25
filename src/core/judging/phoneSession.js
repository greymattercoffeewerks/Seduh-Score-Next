import { el } from '../dom.js';
import { judgePhone } from './judgePhone.js';
import { JudgeDoorError } from './judgeDoor.js';
import { button, control } from './judgingControls.js';

function reopenForm(unit, onReopen) {
  const form = el('form', { className: 'card judge-controls' }, [
    el('h3', { text: 'Reopen a sheet' }),
    el('p', {
      text: 'Wait until all sheets are in unless the organiser has granted early access. The judge must submit again.',
    }),
    control('Seat', { name: 'seat', type: 'number', min: 1, max: 9, required: '' }),
    control('Subject', { name: 'subject' }, unit.subjects),
    control('Reason', { name: 'reason', maxlength: 200, required: '', pattern: '.*\\S.*' }),
    el('button', {
      className: 'btn btn-outline tap-target',
      text: 'Reopen sheet',
      attrs: { type: 'submit' },
    }),
  ]);
  form.onsubmit = (e) => {
    e.preventDefault();
    const { seat, subject, reason } = form.elements;
    if (reason.value.trim())
      onReopen({
        unit_id: unit.unit_id,
        seat: seat.valueAsNumber,
        subject_key: subject.value,
        reason: reason.value.trim(),
        operation_id: crypto.randomUUID(),
      });
  };
  return form;
}

const workKey = (unit, key) => JSON.stringify([unit.unit_id, key]);

export async function mountJudgePhone(root, door) {
  const work = door.read();
  const notice = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const view = el('div', { className: 'judge-controls' });
  const banner = el('div');
  root.classList.add('judge-controls');
  root.replaceChildren(banner, notice, view);
  let model,
    confirmed = false,
    busy = false;
  function persist() {
    try {
      door.write(work);
    } catch {
      notice.textContent = 'Storage full. Keep this page open until your work is sent.';
    }
  }
  async function run(task) {
    if (busy) return;
    busy = true;
    view.inert = true;
    notice.textContent = 'Sending…';
    try {
      const message = await task();
      notice.textContent = message ?? '';
      render();
    } catch (err) {
      const error = err instanceof JudgeDoorError ? err : new JudgeDoorError('server_error');
      notice.textContent = error.message;
      if (error.code === 'pass_unavailable') {
        model = null;
        view.replaceChildren();
      } else if (error.code === 'device_not_approved' && model) {
        model = { ...model, state: 'waiting_for_approval', units: [] };
        render();
      } else if (!model) {
        view.replaceChildren(button('Retry', claim));
      } else {
        render();
      }
    } finally {
      busy = false;
      view.inert = false;
    }
  }
  const claim = () =>
    run(async () => {
      model = await door.claim();
    });
  async function refresh() {
    model = await door.me();
  }
  // Keep only the latest draft per subject. Once a submit is in flight, freeze
  // that exact payload and operation id until an acknowledgement or refusal.
  function remember(unit, { subjectKey, answers }, submit = false) {
    const key = workKey(unit, subjectKey);
    const op = {
      unit_id: unit.unit_id,
      subject_key: subjectKey,
      answers,
      operation_id: crypto.randomUUID(),
    };
    if (!submit) op.client_seq = ++work.seq;
    work.pending[key] = op;
    persist();
    notice.textContent ||= 'Not sent yet.';
    return op;
  }
  function send(unit, op) {
    return run(async () => {
      const key = workKey(unit, op.subject_key);
      const submit = op.client_seq === undefined;
      try {
        const result = await (submit ? door.submit(op) : door.saveDraft(op));
        if (submit ? result.submitted !== true : result.saved !== true)
          throw new JudgeDoorError('server_error');
        if (!submit && result.client_seq > op.client_seq) {
          work.seq = result.client_seq;
          op.client_seq = ++work.seq;
          op.operation_id = crypto.randomUUID();
          persist();
          return 'A newer draft exists. Check your answers before retrying.';
        }
      } catch (error) {
        if (submit && ['sheet_invalid', 'too_large', 'bad_request'].includes(error.code)) {
          remember(unit, { subjectKey: op.subject_key, answers: op.answers });
        }
        throw error;
      }
      unit.own = {
        ...unit.own,
        [op.subject_key]: { state: submit ? 'submitted' : 'draft', answers: op.answers },
      };
      delete work.pending[key];
      persist();
      return submit ? 'Submitted.' : 'Draft saved.';
    });
  }
  function renderUnit(unit) {
    const answers = new Map(),
      states = new Map(),
      retries = [];
    for (const { key, label } of unit.subjects) {
      const id = workKey(unit, key);
      const own = unit.own?.[key];
      if (own?.state === 'submitted' && work.pending[id]) {
        delete work.pending[id];
        persist();
      }
      const op = work.pending[id];
      answers.set(key, op?.answers ?? own?.answers);
      let state = own?.state;
      if (state !== 'submitted') {
        if (unit.state !== 'open') state = 'locked';
        else if (op) {
          state = op.client_seq === undefined ? 'pending' : 'draft';
          retries.push(button('Not sent yet · Retry ' + label, () => send(unit, work.pending[id])));
        }
      }
      states.set(key, state);
    }
    const bySubject = (map) =>
      unit.subjects.length === 1 ? map.get(unit.subjects[0].key) : Object.fromEntries(map);
    view.append(
      judgePhone(
        {
          judgeName: model.judge.name,
          roleLabel: model.judge.role_label,
          unitTitle: unit.title,
          subjects: unit.subjects,
          definition: unit.definition,
          answers: bySubject(answers),
          status: bySubject(states),
        },
        {
          onDraft: (data) => {
            notice.textContent = '';
            remember(unit, data);
          },
          onSave: (data) => send(unit, remember(unit, data)),
          onSubmit: (data) => send(unit, remember(unit, data, true)),
        },
      ),
      ...retries,
    );
    if (
      model.judge.role_key === 'head' &&
      !work.reopen &&
      unit.state !== 'confirmed' &&
      unit.subjects.length
    ) {
      view.append(
        reopenForm(unit, (op) => {
          work.reopen = op;
          persist();
          reopen();
        }),
      );
    }
  }
  function reopen() {
    return run(async () => {
      try {
        if ((await door.reopen(work.reopen)).ok !== true) throw new JudgeDoorError('server_error');
      } catch (error) {
        if (['offline', 'server_error', 'rate_limited'].includes(error.code)) throw error;
        delete work.reopen;
        persist();
        throw error;
      }
      delete work.reopen;
      persist();
      await refresh();
      return 'Sheet reopened.';
    });
  }
  function render() {
    const { event, judge, device, state, units = [] } = model;
    if (event.is_test)
      banner.replaceChildren(el('div', { className: 'is-test-banner', text: 'TEST EVENT' }));
    view.replaceChildren(
      el('h2', { text: event.title }),
      el('p', { text: judge.name + ' · Seat ' + judge.seat + ' · ' + judge.role_label }),
    );
    if (!confirmed) {
      const me = button('This is me', () => {
        confirmed = true;
        if (state === 'ready') run(refresh);
        else render();
      });
      me.classList.replace('btn-outline', 'btn-primary'); // the one thing to press here
      view.append(me);
    } else if (state === 'waiting_for_approval') {
      view.append(
        el('p', { text: 'Waiting for approval. Show the organiser this phone.' }),
        el('strong', { text: device.label }),
        button('Check approval', () => run(refresh)),
      );
    } else {
      view.append(button('Refresh sheets', () => run(refresh)));
      if (work.reopen) view.append(button('Retry reopening seat ' + work.reopen.seat, reopen));
      if (!units.length) view.append(el('p', { text: 'No sheet is open yet.' }));
      units.forEach(renderUnit);
    }
  }
  await claim();
}
