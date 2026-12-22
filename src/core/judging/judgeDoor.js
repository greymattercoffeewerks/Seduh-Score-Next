import { invokeEdgeFunction } from '../edgeFunction.js';
import { parsePassFragment } from './passLink.js';

const messages = {
  pass_unavailable: 'Pass unavailable. Ask the organiser for help.',
  device_not_approved: 'Waiting for approval.',
  grant_required: 'Wait for every sheet or ask the organiser for permission.',
  already_submitted: 'This sheet is already submitted. Refresh to check.',
  unit_not_open: 'This round is closed. Refresh to check.',
  unit_confirmed: 'A confirmed round cannot be reopened.',
  not_all_in: 'Wait for every sheet.',
  config_locked: 'The judging setup is locked.',
  reason_required: 'Give a reason in 1 to 200 characters.',
  unit_not_found: 'Round unavailable.',
  subject_not_found: 'Subject unavailable.',
  seat_not_found: 'Check the seat number.',
  sheet_not_found: 'No submitted sheet was found.',
  sheet_invalid: 'Check your answers and try again.',
  bad_request: 'Check the details and try again.',
  too_large: 'Shorten your answers and try again.',
  method_not_allowed: 'This action is unavailable.',
  rate_limited: 'Please wait a minute before trying again.',
  offline: 'Not sent yet. Check your connection and retry.',
  storage: 'Allow storage on this phone to keep your work.',
  server_error: 'No confirmation. Please retry.',
};

// Discriminate by contract code. Never retain a thrown request, response or server message.
export class JudgeDoorError extends Error {
  constructor(code) {
    const safe = typeof code === 'string' && Object.hasOwn(messages, code) ? code : 'server_error';
    super(messages[safe]);
    this.code = safe;
  }
}

function randomSecret() {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

export async function openJudgeDoor(client, hash, storage) {
  const token = parsePassFragment(hash);
  if (!token) throw new JudgeDoorError('pass_unavailable');
  // Scope local work to this pass without storing the bearer credential.
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const key = 'judge.' + btoa(String.fromCharCode(...new Uint8Array(digest)));
  let device;
  try {
    storage ??= window.localStorage;
    device = JSON.parse(storage.getItem(key)) ?? {
      secret: randomSecret(),
      label:
        'Phone ' + String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0'),
    };
    storage.setItem(key, JSON.stringify(device));
  } catch {
    throw new JudgeDoorError('storage');
  }
  async function send(action, fields = {}) {
    const body = { ...fields, action, token, device_secret: device.secret };
    const { data, error } = await invokeEdgeFunction(client, 'judge-door', body, {
      timeoutMs: 15000,
    });
    if (error?.status === 401) throw new JudgeDoorError('pass_unavailable');
    if (error?.status === 429) throw new JudgeDoorError('rate_limited');
    if (error?.offline || error?.timedOut) throw new JudgeDoorError('offline');
    if (error) throw new JudgeDoorError(error.payload?.error);
    if (!data) throw new JudgeDoorError('server_error');
    return data;
  }
  return {
    claim: () => send('claim', { device_label: device.label }),
    me: () => send('me'),
    saveDraft: (fields) => send('save_draft', fields),
    submit: (fields) => send('submit', fields),
    reopen: (fields) => send('reopen', fields),
    read: () => JSON.parse(storage.getItem(key + '.work')) ?? { seq: 0, pending: {} },
    write: (work) => storage.setItem(key + '.work', JSON.stringify(work)),
  };
}
