import { validateRoleMap } from './panel.js';
import { libraryRoles, sheetsForRole, SHEET_LIBRARY } from './sheetLibrary.js';

export const PASS_HOURS = Object.freeze([12, 24, 48]);

// choices: { [role]: sheetKey }. Returns what `judge_config_save` takes. The database re-checks everything; this
// catches a bad pick before the call and keeps the payload to the sheets actually used.
export function buildSetup(choices, passHours = 12, library = SHEET_LIBRARY) {
  const roles = libraryRoles(library);
  const roleMap = {};
  for (const role of roles) {
    const key = choices?.[role];
    if (!sheetsForRole(role, library).some((sheet) => sheet.key === key)) {
      return { ok: false, problems: [{ code: 'role_unmapped', path: role }] };
    }
    roleMap[role] = key;
  }
  if (!PASS_HOURS.includes(passHours)) {
    return { ok: false, problems: [{ code: 'config_invalid', path: 'pass_hours' }] };
  }
  const used = new Set(Object.values(roleMap));
  const definitions = library
    .filter((sheet) => used.has(sheet.key))
    // `title` is for the setup screen only; the stored definition is the sheet itself.

    .map((sheet) => Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== 'title')));
  const checked = validateRoleMap(definitions, roleMap);
  if (!checked.ok) return checked;
  return { ok: true, definitions, roleMap, passHours };
}

// The organiser-readable reason for a database hint. Unknown hints get the generic line.
export function setupMessage(hint) {
  if (hint === 'config_locked')
    return 'Passes are already issued, so the sheets can no longer change.';
  if (hint === 'definition_invalid' || hint === 'role_map_invalid' || hint === 'config_invalid')
    return 'Those sheets were not accepted. Check each judge type has a sheet.';
  return 'Could not save the sheets. Try again.';
}
