// One registration engine, many field lists. A format (or the one-person default below) describes WHAT it asks for as
// data; this module checks a draft against it. Nothing here names a format, so BTC's team of four and a single
// competitor use the same code (module boundary, handoff §6).
//
// spec = { titleKey, contact: [field], members: { count, label, fields: [field] } | null }
// titleKey: the contact field that names a registration on the organiser's list (a person's name, a team's name).
// field = { key, label, type: 'text'|'email'|'phone'|'country'|'dob', required, max? }
// draft = { contact: {key: value}, members: [{key: value}], consent: boolean }
import { parsePhone, phoneErrorMessage, DEFAULT_COUNTRY } from './phone.js';
import { REGISTRATION_LIMITS } from './registration.js';
import { isCountryCode } from './country.js';

export const MIN_AGE = 18;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const PERSON_SPEC = Object.freeze({
  titleKey: 'name',
  contact: [
    {
      key: 'name',
      label: 'Full name',
      type: 'text',
      required: true,
      max: REGISTRATION_LIMITS.displayName,
    },
    { key: 'email', label: 'Email', type: 'email', required: true, max: REGISTRATION_LIMITS.email },
    { key: 'phone', label: 'Phone', type: 'phone', required: true },
    { key: 'country', label: 'Country', type: 'country', required: true },
    {
      key: 'cafe',
      label: 'Cafe or team',
      type: 'text',
      required: false,
      max: REGISTRATION_LIMITS.cafe,
    },
    { key: 'dob', label: 'Date of birth', type: 'dob', required: true },
  ],
  members: null,
});

// Whole years between an ISO date (YYYY-MM-DD) and `now`; null for anything that is not a real date in the past.
export function ageOn(dob, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob ?? '');
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d)
    return null;
  const n = new Date(now);
  let age = n.getUTCFullYear() - y;
  if (n.getUTCMonth() + 1 < mo || (n.getUTCMonth() + 1 === mo && n.getUTCDate() < d)) age -= 1;
  return age >= 0 ? age : null;
}

function fieldProblem(field, value, now, country) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v) return field.required ? `${field.label} is required.` : null;
  if (field.max && v.length > field.max)
    return `${field.label} is too long (${field.max} characters at most).`;
  if (field.type === 'email' && !EMAIL.test(v))
    return `${field.label} does not look like an email address.`;
  if (field.type === 'country' && !isCountryCode(v))
    return `${field.label} must be chosen from the list.`;
  if (field.type === 'phone') {
    const p = parsePhone(v, { country: country ?? DEFAULT_COUNTRY });
    return p.ok ? null : phoneErrorMessage(p.code);
  }
  if (field.type === 'dob') {
    const age = ageOn(v, now);
    if (age === null) return `${field.label} must be a real date.`;
    if (age < MIN_AGE) return `You must be ${MIN_AGE} or older to register.`;
  }
  return null;
}

// -> { ok, errors: [{ path, message }] }. path is 'contact.email' or 'members.2.dob', so a form can mark the box.
export function validateRegistration(spec, draft, { now = new Date() } = {}) {
  const errors = [];
  const contact = draft?.contact ?? {};
  for (const f of spec.contact) {
    const msg = fieldProblem(f, contact[f.key], now, contact.country);
    if (msg) errors.push({ path: `contact.${f.key}`, message: msg });
  }
  if (spec.members) {
    const members = draft?.members ?? [];
    if (members.length !== spec.members.count) {
      errors.push({
        path: 'members',
        message: `Add exactly ${spec.members.count} ${spec.members.label.toLowerCase()}s.`,
      });
    }
    members.forEach((m, i) => {
      for (const f of spec.members.fields) {
        const msg = fieldProblem(f, m?.[f.key], now, contact.country);
        if (msg)
          errors.push({
            path: `members.${i}.${f.key}`,
            message: `${spec.members.label} ${i + 1}: ${msg}`,
          });
      }
    });
  }
  if (draft?.consent !== true)
    errors.push({ path: 'consent', message: 'Please tick the box to agree.' });
  return { ok: errors.length === 0, errors };
}
