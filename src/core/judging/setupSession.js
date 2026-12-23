import { el } from '../dom.js';
import { getSupabase } from '../supabaseClient.js';
import { control } from './judgingControls.js';
import { ROLE_LABELS, SHEET_LIBRARY, libraryRoles, sheetsForRole } from './sheetLibrary.js';
import { PASS_HOURS, buildSetup, setupMessage } from './setup.js';

// Step 1 of judging: the organiser picks a sheet for each kind of judge and saves. Not linked from any competition
// screen; a format mounts it when it opts in. `onSaved` lets the host move on to issuing passes.
export function mountJudgingSetup(
  root,
  { orgId, eventId, library = SHEET_LIBRARY, client = getSupabase(), onSaved } = {},
) {
  const notice = el('p', { attrs: { role: 'status', 'aria-live': 'polite' } });
  const form = el('form', { className: 'judge-controls card' });
  form.append(
    el('h2', { text: 'Set up the score sheets' }),
    el('p', {
      text: 'Pick a sheet for each kind of judge. You can issue judge QR passes once this is saved.',
    }),
  );
  for (const role of libraryRoles(library)) {
    form.append(
      control(
        ROLE_LABELS[role] ?? role,
        { name: role },
        sheetsForRole(role, library).map((sheet) => ({
          key: sheet.key,
          label: sheet.title ?? sheet.key,
        })),
      ),
    );
  }
  form.append(
    control(
      'QR links valid for',
      { name: 'hours' },
      PASS_HOURS.map((h) => ({ key: h, label: h + ' hours after the event' })),
    ),
    el('p', {
      className: 'form-field-hint',
      text: 'These are sample sheets for practice. They are not an official competition sheet.',
    }),
    el('button', {
      text: 'Save sheets',
      className: 'btn btn-primary tap-target',
      attrs: { type: 'submit' },
    }),
  );
  let busy = false;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const choices = Object.fromEntries(
      libraryRoles(library).map((role) => [role, form.elements[role].value]),
    );
    const setup = buildSetup(choices, Number(form.elements.hours.value), library);
    if (!setup.ok) {
      notice.textContent = setupMessage('config_invalid');
      return;
    }
    busy = true;
    notice.textContent = 'Saving…';
    try {
      const { data, error } = await client.rpc('judge_config_save', {
        p_org_id: orgId,
        p_operation_id: crypto.randomUUID(),
        p_event_id: eventId,
        p_definitions: setup.definitions,
        p_role_map: setup.roleMap,
        p_pin_required: false,
        p_pass_hours: setup.passHours,
      });
      if (error || !data) throw error ?? new Error('no data');
      notice.textContent = 'Sheets saved.';
      onSaved?.(setup);
    } catch (error) {
      notice.textContent = setupMessage(error?.hint);
    } finally {
      busy = false;
    }
  };
  root.replaceChildren(el('section', { className: 'judge-controls' }, [notice, form]));
  // A setup saved earlier is shown, not lost on reload. Reading it is best effort: the form works without it.
  client
    .rpc('judge_config_get', { p_org_id: orgId, p_event_id: eventId })
    .then(({ data }) => {
      const saved = data?.config;
      if (!saved) return;
      for (const [role, key] of Object.entries(saved.role_map ?? {})) {
        const select = form.elements[role];
        if (select && [...select.options].some((o) => o.value === key)) select.value = key;
      }
      notice.textContent =
        'Sheets are already saved. You can change them until judge passes are issued.';
    })
    .catch(() => {});
}
