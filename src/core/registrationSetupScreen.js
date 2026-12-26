// The organiser's registration setup (#/events/<id>/registration/setup): open or closed, place limit, closing time,
// the fee rule (you collect fees yourself; Seduh Score takes no payment) and the reference prefix. One screen, saved
// with one button, through save_registration_settings. Format-agnostic: the composition root says which formats take
// registrations; this screen reads the event's own format only to refuse the others.
import { el, setFeedback, setBusyDisabled } from './dom.js';
import { getSupabase } from './supabaseClient.js';
import { findEvent } from './events.js';
import { renderStatusBand } from './statusBand.js';
import { feeRuleProblem, MAX_DEADLINE_HOURS } from './registrationGate.js';
import { appendPlansLink } from './plansLink.js';
import {
  loadRegistrationSettings,
  saveRegistrationSettings,
  describeRegistrationError,
  registrationFormUrl,
} from './registrationApi.js';

export const DEFAULT_SETTINGS = Object.freeze({
  isOpen: false,
  placeLimit: '',
  closesAt: '',
  feeMode: 'none',
  feeDeadlineHours: '48',
  feeNote: '',
  refPrefix: 'SS',
  autoRelease: false,
});

// A stored timestamp as the value of a datetime-local box (the organiser's own clock), '' for none.
export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromRow(row) {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    isOpen: row.is_open,
    placeLimit: row.place_limit == null ? '' : String(row.place_limit),
    closesAt: toLocalInput(row.closes_at),
    feeMode: row.fee_mode,
    feeDeadlineHours: row.fee_deadline_hours == null ? '48' : String(row.fee_deadline_hours),
    feeNote: row.fee_note ?? '',
    refPrefix: row.ref_prefix,
    autoRelease: row.auto_release,
  };
}

// Pure. What the form says, as the database wants it, or { error, field }.
export function toSavePayload(form) {
  const prefix = form.refPrefix.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(prefix)) {
    return {
      error: 'The reference prefix is 2 to 6 capital letters or digits.',
      field: 'refPrefix',
    };
  }
  let placeLimit = null;
  if (form.placeLimit.trim() !== '') {
    placeLimit = Number(form.placeLimit);
    if (!Number.isInteger(placeLimit) || placeLimit < 1 || placeLimit > 1000) {
      return {
        error: 'The place limit is a whole number from 1 to 1000, or blank for no limit.',
        field: 'placeLimit',
      };
    }
  }
  let closesAt = null;
  if (form.closesAt) {
    const d = new Date(form.closesAt);
    if (Number.isNaN(d.getTime()))
      return { error: 'That closing time is not a real date.', field: 'closesAt' };
    closesAt = d.toISOString();
  }
  const rule = { mode: form.feeMode, deadlineHours: Number(form.feeDeadlineHours) };
  const problem = feeRuleProblem(rule);
  if (problem) return { error: problem, field: 'feeDeadlineHours' };
  const note = form.feeNote.trim();
  if (note.length > 300)
    return { error: 'The fee note is 300 characters at most.', field: 'feeNote' };
  return {
    isOpen: form.isOpen,
    placeLimit,
    closesAt,
    feeMode: form.feeMode,
    feeDeadlineHours: form.feeMode === 'deadline' ? Number(form.feeDeadlineHours) : null,
    feeNote: note || null,
    refPrefix: prefix,
    autoRelease: form.feeMode === 'deadline' && form.autoRelease,
  };
}

const FEE_CHOICES = [
  ['none', 'No fee', 'Everyone who registers is ready at once.'],
  [
    'deadline',
    'Fee, with a payment deadline',
    'Unpaid after the deadline: the registration lapses and is not seeded onto the roster.',
  ],
  [
    'open',
    'Fee, no deadline',
    'A registration is only seeded onto the roster once you tick Fee received.',
  ],
];

export async function mountRegistrationSetupScreen(
  root,
  { eventId, orgSlug, takesRegistrations = () => true, client = getSupabase(), signal } = {},
) {
  root.replaceChildren();
  const page = el('main', { className: 'screen-container reg-setup' });
  root.appendChild(page);
  page.appendChild(el('p', { text: 'Loading…', attrs: { role: 'status' } }));

  let event;
  let form;
  try {
    event = await findEvent(eventId, client);
    form = fromRow(await loadRegistrationSettings(client, eventId));
  } catch {
    page.replaceChildren(
      el('p', {
        className: 'screen-feedback',
        text: 'Could not load registration setup. Refresh and try again.',
        attrs: { role: 'alert' },
      }),
    );
    return { unmount() {} };
  }
  if (signal?.aborted) return { unmount() {} };
  if (!takesRegistrations(event.format)) {
    page.replaceChildren(
      el('h1', { text: 'Registration' }),
      el('p', { text: 'This type of event does not take registrations.' }),
    );
    return { unmount() {} };
  }

  // Two persistent regions: progress and success are polite, a problem is an alert. A problem with one box also marks
  // that box invalid and points it at the message, so a screen reader reads it when the box takes focus.
  const feedback = el('p', { className: 'screen-feedback', attrs: { role: 'status' } });
  const problem = el('p', {
    className: 'screen-feedback',
    id: 'regs-problem',
    attrs: { role: 'alert' },
  });
  const say = (message, tone) => {
    setFeedback(tone === 'error' ? feedback : problem, '');
    setFeedback(tone === 'error' ? problem : feedback, message, tone);
  };
  const markedInputs = new Set();
  const clearMarks = () => {
    for (const i of markedInputs) {
      i.removeAttribute('aria-invalid');
      i.removeAttribute('aria-describedby');
    }
    markedInputs.clear();
  };
  const inputs = {};
  const field = (key, label, input, hint) => {
    inputs[key] = input;
    const id = `regs-${key}`;
    input.id = id;
    return el(
      'div',
      { className: 'form-field' },
      [
        el('label', { className: 'form-field-label', text: label, attrs: { for: id } }),
        input,
        hint ? el('p', { className: 'form-field-hint', text: hint }) : null,
      ].filter(Boolean),
    );
  };
  const text = (key, attrs = {}) => {
    const i = el('input', { className: 'field-input', attrs: { type: 'text', ...attrs } });
    i.value = form[key];
    i.addEventListener('input', () => (form[key] = i.value));
    return i;
  };

  const openBox = el('input', { id: 'regs-open', attrs: { type: 'checkbox' } });
  openBox.checked = form.isOpen;
  openBox.addEventListener('change', () => (form.isOpen = openBox.checked));

  const limit = text('placeLimit', { inputmode: 'numeric', placeholder: 'No limit' });
  const closes = el('input', { className: 'field-input', attrs: { type: 'datetime-local' } });
  closes.value = form.closesAt;
  closes.addEventListener('input', () => (form.closesAt = closes.value));

  const deadlineWrap = el('div', { className: 'reg-deadline' });
  const feeRadios = FEE_CHOICES.map(([value, label, hint]) => {
    const r = el('input', {
      attrs: { type: 'radio', name: 'regs-fee', value, id: `regs-fee-${value}` },
    });
    r.checked = form.feeMode === value;
    r.addEventListener('change', () => {
      form.feeMode = value;
      drawDeadline();
    });
    return el('label', { className: 'reg-choice', attrs: { for: r.id } }, [
      r,
      el('span', {}, [
        el('strong', { text: label }),
        el('br'),
        el('span', { className: 'form-field-hint', text: hint }),
      ]),
    ]);
  });
  function drawDeadline() {
    if (form.feeMode !== 'deadline') return deadlineWrap.replaceChildren();
    const hours = text('feeDeadlineHours', { inputmode: 'numeric' });
    const auto = el('input', { id: 'regs-auto', attrs: { type: 'checkbox' } });
    auto.checked = form.autoRelease;
    auto.addEventListener('change', () => (form.autoRelease = auto.checked));
    deadlineWrap.replaceChildren(
      field(
        'feeDeadlineHours',
        'Deadline (hours after registering)',
        hours,
        `1 to ${MAX_DEADLINE_HOURS}.`,
      ),
      el('label', { className: 'reg-choice', attrs: { for: 'regs-auto' } }, [
        auto,
        el('span', {
          text: 'Release the place when the deadline passes without a fee, so someone else can take it.',
        }),
      ]),
    );
  }
  drawDeadline();

  const note = el('textarea', { className: 'field-input', attrs: { rows: '3', maxlength: '300' } });
  note.value = form.feeNote;
  note.addEventListener('input', () => (form.feeNote = note.value));

  const save = el('button', {
    className: 'btn btn-primary btn-lg',
    text: 'Save registration setup',
    attrs: { type: 'submit' },
  });
  const link = registrationFormUrl(orgSlug, eventId);
  const copy = el('button', {
    className: 'btn btn-outline',
    text: 'Copy form link',
    attrs: { type: 'button' },
  });
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(link);
      say('Link copied.', 'success');
    } catch {
      say(`Copy this link: ${link}`);
    }
  });

  const formNode = el('form', { attrs: { novalidate: 'novalidate' } }, [
    el('label', { className: 'reg-choice', attrs: { for: 'regs-open' } }, [
      openBox,
      el('span', {}, [
        el('strong', { text: 'Registration is open' }),
        el('br'),
        el('span', {
          className: 'form-field-hint',
          text: 'Anyone with the form link can register while it is open. Tick it off to stop new registrations.',
        }),
      ]),
    ]),
    field(
      'placeLimit',
      'Place limit',
      limit,
      'Leave blank for no limit. When full, the form says so.',
    ),
    field(
      'closesAt',
      'Registration closes',
      closes,
      'Your own time. Leave blank to keep it open until you close it.',
    ),
    el('fieldset', { className: 'reg-fee-choices' }, [
      el('legend', { text: 'Fees (you collect them, not Seduh Score)' }),
      ...feeRadios,
      deadlineWrap,
    ]),
    field(
      'feeNote',
      'Note shown to people who register',
      note,
      'For example how to pay. Seduh Score never takes, holds or checks a payment.',
    ),
    field(
      'refPrefix',
      'Reference prefix',
      text('refPrefix', { maxlength: '6' }),
      'References look like SS-7K4M-2QX9. Use your own letters if you like, such as BSRC.',
    ),
    save,
    feedback,
    problem,
  ]);

  // is_test must render unmistakably on every screen of a test event (D9).
  const band = renderStatusBand(event);
  page.replaceChildren(
    ...(band ? [band] : []),
    el('h1', { text: 'Registration setup', attrs: { tabindex: '-1' } }),
    el('p', { text: event.name }),
    el('div', { className: 'reg-linkrow' }, [el('code', { text: link }), copy]),
    formNode,
    el('p', {}, [
      el('a', {
        text: 'Edit the info page: venue, rules PDF, updates',
        attrs: { href: `#/events/${eventId}/registration/page` },
      }),
    ]),
    el('p', {}, [
      el('a', {
        text: 'See who has registered',
        attrs: { href: `#/events/${eventId}/registration` },
      }),
    ]),
  );

  formNode.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (save.getAttribute('aria-busy') === 'true') return;
    clearMarks();
    const payload = toSavePayload(form);
    if (payload.error) {
      say(payload.error, 'error');
      const box = inputs[payload.field] ?? null;
      if (box) {
        box.setAttribute('aria-invalid', 'true');
        box.setAttribute('aria-describedby', 'regs-problem');
        markedInputs.add(box);
        box.focus();
      }
      return;
    }
    setBusyDisabled(save, true);
    say('Saving…');
    try {
      await saveRegistrationSettings(client, event.org_id, eventId, payload);
      say('Saved.', 'success');
    } catch (err) {
      say(describeRegistrationError(err), 'error');
      appendPlansLink(problem, err);
    } finally {
      setBusyDisabled(save, false);
    }
  });
  return { unmount() {} };
}
