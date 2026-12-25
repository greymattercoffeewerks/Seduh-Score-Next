import { el } from '../../core/dom.js';
import { createCardFeedback } from '../../core/publishCardKit.js';
import { cleanText, MAX_PLACINGS, normalisePlacings } from './placings.js';
import { parseResultsCsv, SAMPLE_CSV } from './csv.js';
import { buildResultsOnlyPayload } from './payload.js';
import {
  CONSENT_SENTENCE,
  LABEL_ORGANISER_REPORTED,
  problemWords,
  statusWords,
  submitErrorWords,
} from './words.js';
import './entryScreen.css';

let serial = 0;
const copy = (tag, text, className) => el(tag, { text, className });
const button = (text) =>
  el('button', { text, className: 'btn btn-outline tap-target', attrs: { type: 'button' } });
const section = (heading, ...children) =>
  el('section', { className: 'card ro-section' }, [copy('h2', heading), ...children]);

function field(name, title, attrs = {}, tag = 'input') {
  const id = 'ro-' + ++serial;
  const input = el(tag, { id, className: 'field-input tap-target', attrs: { name, ...attrs } });
  const error = el('span', { id: id + '-error', className: 'form-field-error' });
  const element = el('div', { className: 'form-field' }, [
    el('label', { className: 'form-field-label', text: title, attrs: { for: id } }),
    input,
    error,
  ]);
  function show(message) {
    error.textContent = message || '';
    error.hidden = !message;
    if (message) {
      input.setAttribute('aria-describedby', error.id);
      input.setAttribute('aria-invalid', 'true');
    } else {
      input.removeAttribute('aria-describedby');
      input.removeAttribute('aria-invalid');
    }
  }
  show('');
  return { input, element, show };
}
const values = (fields) =>
  Object.fromEntries(Object.entries(fields).map(([key, f]) => [key, cleanText(f.input.value)]));

function previewCard(payload, credit) {
  const list = el('ol');
  for (const { place, name, team, country } of payload.placings) {
    list.append(
      el('li', {}, [
        copy('strong', String(place), 'tabular-nums'),
        el('div', {}, [
          copy('b', name),
          copy('small', [team, country].filter(Boolean).join(' · ')),
        ]),
      ]),
    );
  }
  return el('article', { className: 'ro-preview' }, [
    copy('strong', LABEL_ORGANISER_REPORTED, 'ro-source'),
    copy('h3', payload.event_name || 'Event name'),
    copy(
      'p',
      [payload.competition_name, payload.event_date, payload.venue, payload.city]
        .filter(Boolean)
        .join(' · '),
    ),
    list,
    ...(credit ? [copy('p', credit, 'ro-credit')] : []),
  ]);
}

// `extra` turns this into the open (no account) form: { title, lede, top (node above the event details), beforeConsent (node
// above the consent tick), ready() (extra condition for Submit), credit() (the preview's credit line) }. Without it, the
// signed-in organiser's form is unchanged. Returns { refresh } so the host can re-check Submit after its own fields change.
export function renderResultsOnlyEntry(
  root,
  { orgName, submit, now, initial, onSubmitted, extra },
) {
  const credit = () => (extra ? extra.credit?.() : 'Reported by ' + cleanText(orgName));
  const feedback = createCardFeedback();
  const eventFields = {
    name: field('name', 'Event name', { required: '' }),
    event_date: field('event_date', 'Date', { type: 'date' }),
    venue: field('venue', 'Venue'),
    city: field('city', 'City'),
    competition_name: field('competition_name', 'Competition name'),
  };
  if (initial) {
    for (const [key, field] of Object.entries(eventFields))
      field.input.value = initial[key === 'name' ? 'event_name' : key] ?? '';
  }
  const details = el(
    'div',
    { className: 'ro-fields' },
    Object.values(eventFields).map((f) => f.element),
  );
  const add = button('Add row');
  const table = el('table', { attrs: { 'aria-label': 'Final placings' } });
  const body = el('tbody');
  table.append(body);
  const listError = copy('p', '', 'form-field-error');
  const rows = [];
  const touched = new WeakSet();
  const csv = field(
    'csv',
    'Paste CSV',
    { rows: 4, placeholder: 'Placing,Name,Team or cafe,Country' },
    'textarea',
  );
  const file = field('file', 'Choose a CSV file', { type: 'file', accept: '.csv,text/csv' });
  const sample = button('Download sample CSV');
  sample.onclick = () => {
    const url = URL.createObjectURL(new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }));
    const link = el('a', { attrs: { href: url, download: 'seduh-results-sample.csv' } });
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };
  const load = button('Import CSV');
  const discard = button('Discard CSV');
  const importer = el('details', { className: 'ro-import' }, [
    copy('summary', 'Import from CSV', 'tap-target'),
    copy(
      'p',
      'Columns: Placing and Name are required; Team or cafe and Country are optional. You can paste straight from Excel or Google Sheets. Import replaces the rows below.',
    ),
    sample,
    csv.element,
    file.element,
    el('div', { className: 'ro-actions' }, [load, discard]),
  ]);
  const consent = el('input', { attrs: { type: 'checkbox', required: '' } });
  const preview = el('div');
  const send = el('button', {
    className: 'btn btn-primary tap-target',
    text: 'Submit',
    attrs: { type: 'submit' },
  });
  const controls = el('fieldset', { className: 'ro-stack' }, [
    ...(extra?.top ? [extra.top] : []),
    section('Event details', copy('p', 'Only the event name is required.'), details),
    section(
      'Final placings',
      copy('p', 'Enter the places as awarded, including ties. Team and country are optional.'),
      importer,
      table,
      listError,
      add,
    ),
    section('Public preview', preview),
    ...(extra?.beforeConsent ? [extra.beforeConsent] : []),
    el('label', { className: 'ro-consent tap-target' }, [consent, copy('span', CONSENT_SENTENCE)]),
    send,
  ]);
  const form = el(
    'form',
    { className: 'ro-entry ro-stack', attrs: { novalidate: '' } },
    [
      // the open page puts its title and lede on its own band (extra.noHeader), so it does not repeat them here
      extra?.noHeader
        ? null
        : el('header', {}, [
            copy('p', extra ? 'Seduh Score' : cleanText(orgName), 'ro-source'),
            copy('h1', extra?.title ?? 'Report results'),
            copy('p', extra?.lede ?? 'Your first submission goes to the owner for review.'),
          ]),
      controls,
      feedback.element,
    ].filter(Boolean),
  );
  let reading = false;
  let importError = '';
  let busy = false;
  function appendRow(data = {}) {
    const fields = {
      place: field('place', 'Place', { inputmode: 'numeric', required: '' }),
      name: field('competitor', 'Name', { required: '' }),
      team: field('team', 'Team'),
      country: field('country', 'Country', { placeholder: 'BN' }),
    };
    const remove = button('Remove');
    const tr = el('tr', {}, [
      ...Object.entries(fields).map(([key, f]) => {
        f.input.value = data[key] ?? '';
        return el('td', {}, [f.element]);
      }),
      el('td', {}, [remove]),
    ]);
    const row = { fields, remove };
    remove.onclick = () => {
      const index = rows.indexOf(row);
      rows.splice(index, 1);
      tr.remove();
      refresh();
      (rows[index]?.fields.place.input ?? add).focus();
    };
    rows.push(row);
    body.append(tr);
    return fields.place.input;
  }
  function refresh() {
    const event = values(eventFields);
    const date = eventFields.event_date;
    date.show(!date.input.validity.valid ? 'Enter a valid event date.' : '');
    const result = normalisePlacings(rows.map((row) => values(row.fields)));
    const name = eventFields.name;
    name.show(touched.has(name.input) && !event.name ? 'Enter an event name.' : '');
    rows.forEach(({ fields, remove }, i) => {
      remove.setAttribute('aria-label', 'Remove row ' + (i + 1));
      for (const [key, f] of Object.entries(fields)) {
        const issue = result.problems.find((p) => p.row === i + 1 && p.code.startsWith(key + '_'));
        f.show(touched.has(f.input) && issue ? problemWords[issue.code] : '');
      }
    });
    listError.hidden = rows.length > 0;
    listError.textContent = rows.length ? '' : problemWords.too_few;
    add.disabled = rows.length >= MAX_PLACINGS;
    const pending = !!csv.input.value.trim() || !!importError;
    load.disabled = reading || !csv.input.value.trim();
    discard.disabled = reading || !pending;
    send.disabled =
      busy ||
      reading ||
      pending ||
      !event.name ||
      !result.ok ||
      !consent.checked ||
      !eventFields.event_date.input.validity.valid ||
      (extra?.ready ? !extra.ready() : false);
    const payload = buildResultsOnlyPayload({
      event,
      placings: result.placings,
      now: typeof now === 'function' ? now() : now,
    });
    preview.replaceChildren(previewCard(payload, credit()));
    return { event, placings: result.placings };
  }
  function clearImport() {
    csv.input.value = '';
    file.input.value = '';
    csv.show('');
    file.show('');
    importError = '';
    feedback.say('');
    refresh();
  }
  function importRows() {
    const { rows: incoming, problems } = parseResultsCsv(csv.input.value, { validate: true });
    if (problems.length) {
      importError =
        'Check the CSV lines before importing.\n' +
        problems
          .map(
            ({ code, line }) =>
              'Line ' +
              line +
              ' · ' +
              (code === 'too_many' && line === 201 ? 'Use up to 200 lines.' : problemWords[code]),
          )
          .join('\n');
      csv.show(importError);
      refresh();
      csv.input.focus();
      return;
    }
    rows.length = 0;
    body.replaceChildren();
    incoming.forEach(appendRow);
    clearImport();
    importer.open = false;
    feedback.say('Placings imported. Review them before submitting.');
    rows[0].fields.place.input.focus();
  }
  file.input.onchange = async () => {
    const selected = file.input.files[0];
    if (!selected) return;
    reading = true;
    csv.input.disabled = file.input.disabled = true;
    refresh();
    try {
      csv.input.value = await selected.text();
      file.show('');
      importError = '';
      csv.show('');
      feedback.say('File loaded. Select Import CSV to replace the rows.');
      if (!csv.input.value.trim()) importRows();
    } catch {
      importError = 'Could not read the file. Choose another CSV.';
      file.show(importError);
      feedback.say(importError);
    } finally {
      reading = false;
      file.input.value = '';
      csv.input.disabled = file.input.disabled = false;
      refresh();
    }
  };
  load.onclick = importRows;
  discard.onclick = clearImport;
  add.onclick = () => {
    const next = appendRow();
    refresh();
    next.focus();
  };
  form.oninput = ({ target }) => {
    if (target === csv.input) {
      importError = '';
      csv.show('');
      file.show('');
    }
    touched.add(target);
    feedback.say('');
    refresh();
  };
  form.addEventListener('focusout', ({ target }) => {
    if (target.matches('input[required]')) {
      touched.add(target);
      refresh();
    }
  });
  consent.onchange = refresh;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { event, placings } = refresh();
    if (send.disabled) return;
    busy = true;
    controls.disabled = true;
    send.disabled = true;
    feedback.say('Submitting results…');
    try {
      const response = await submit(event, placings, consent.checked);
      if (response?.error) throw response.error;
      feedback.say(statusWords(response?.status), 'success');
      onSubmitted?.(response);
    } catch (error) {
      busy = false;
      controls.disabled = false;
      refresh();
      feedback.say(submitErrorWords(error?.hint, error?.code), 'error');
    }
  };
  if (initial) initial.placings.forEach((row) => appendRow(row));
  else appendRow();
  root.replaceChildren(form);
  refresh();
  return { refresh };
}
