// Registrations -> a CSV table spec for core/export.js. Pure and format-agnostic: the columns come from the field list
// (spec) the event's format uses. Everything in a row was typed by the public, so a cell that a spreadsheet would
// run as a formula (starts with = + - @ tab or return) is defended with a leading apostrophe; a canonical phone
// number (+ and digits only, checked on submit) is left alone so it stays a number a person can dial.
import { countryName } from './country.js';
import { STATUS_LABEL, statusOf } from './registrationApi.js';

const FORMULA_START = /^[=+\-@\t\r]/;
const DIALABLE = /^\+\d{6,15}$/;

export function safeCell(value) {
  if (value == null) return '';
  const text = String(value);
  if (DIALABLE.test(text)) return text;
  return FORMULA_START.test(text) ? `'${text}` : text;
}

function shown(field, value) {
  if (value == null || value === '') return '';
  return field.type === 'country' ? countryName(value) : value;
}

export function buildRegistrationsTable(rows, settings, spec, now = Date.now()) {
  const columns = [
    { key: 'reference', label: 'Reference' },
    { key: 'status', label: 'Status' },
    { key: 'registered', label: 'Registered (UTC)' },
    { key: 'feeOn', label: 'Fee received on' },
    { key: 'feeNote', label: 'Fee note' },
    ...spec.contact.map((f) => ({ key: `c.${f.key}`, label: f.label })),
  ];
  const count = spec.members?.count ?? 0;
  for (let i = 1; i <= count; i++) {
    for (const f of spec.members.fields) {
      columns.push({ key: `m${i}.${f.key}`, label: `${spec.members.label} ${i} ${f.label}` });
    }
  }
  const out = rows.map((row) => {
    const line = {
      reference: row.reference,
      status: STATUS_LABEL[statusOf(row, settings, now).status],
      registered: row.registered_at ? new Date(row.registered_at).toISOString() : '',
      feeOn: row.fee_received_on ?? '',
      feeNote: row.fee_note ?? '',
    };
    for (const f of spec.contact) {
      line[`c.${f.key}`] = shown(f, row.contact?.[f.key] ?? (f.key === 'email' ? row.email : ''));
    }
    const members = Array.isArray(row.members) ? row.members : [];
    for (let i = 1; i <= count; i++) {
      for (const f of spec.members.fields) {
        line[`m${i}.${f.key}`] = shown(f, members[i - 1]?.[f.key]);
      }
    }
    for (const k of Object.keys(line)) line[k] = safeCell(line[k]);
    return line;
  });
  return { title: 'Registrations', columns, rows: out };
}
