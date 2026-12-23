// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { SHEET_LIBRARY, libraryRoles, sheetsForRole } from './sheetLibrary.js';
import { validateDefinition } from './sheetDefinition.js';
import { validateRoleMap } from './panel.js';
import { buildSetup, setupMessage } from './setup.js';
import { mountJudgingSetup } from './setupSession.js';

const pick = {
  sensory: 'sample_sensory_v1',
  technical: 'sample_technical_v1',
  head: 'sample_head_v1',
};

it('every library sheet is a valid definition, with a unique key', () => {
  for (const sheet of SHEET_LIBRARY)
    expect(validateDefinition(sheet), sheet.key).toMatchObject({ ok: true });
  expect(new Set(SHEET_LIBRARY.map((s) => s.key)).size).toBe(SHEET_LIBRARY.length);
});

it('the library covers sensory, technical and head, and none is named after a competition body', () => {
  expect(libraryRoles()).toEqual(['sensory', 'technical', 'head']);
  for (const sheet of SHEET_LIBRARY)
    expect(JSON.stringify(sheet)).not.toMatch(/abtc|acf|sca|wbc|btc/i);
  for (const sheet of SHEET_LIBRARY) expect(sheet.title).toMatch(/sample/i);
});

it('buildSetup returns exactly what the database accepts, minus screen-only titles', () => {
  const setup = buildSetup(pick, 24);
  expect(setup).toMatchObject({ ok: true, passHours: 24, roleMap: pick });
  expect(setup.definitions).toHaveLength(3);
  expect(setup.definitions.every((d) => !('title' in d))).toBe(true);
  expect(validateRoleMap(setup.definitions, setup.roleMap).ok).toBe(true);
});

it('buildSetup refuses a missing role, a sheet for the wrong role and unknown hours', () => {
  expect(buildSetup({ ...pick, head: undefined }).problems[0]).toEqual({
    code: 'role_unmapped',
    path: 'head',
  });
  expect(buildSetup({ ...pick, head: 'sample_sensory_v1' }).ok).toBe(false);
  expect(buildSetup(pick, 7).problems[0].code).toBe('config_invalid');
  expect(sheetsForRole('head').map((s) => s.key)).toEqual(['sample_head_v1']);
});

it('maps database hints to organiser words', () => {
  expect(setupMessage('config_locked')).toMatch(/already issued/);
  expect(setupMessage('anything_else')).toMatch(/Could not save/);
});

function mount(rpc) {
  const root = document.createElement('main');
  document.body.append(root);
  const onSaved = vi.fn();
  mountJudgingSetup(root, { orgId: 'o', eventId: 'e', client: { rpc }, onSaved });
  return { root, onSaved };
}

it('saves through judge_config_save with the chosen sheets and says so', async () => {
  const rpc = vi.fn(async () => ({ data: { ok: true } }));
  const { root, onSaved } = mount(rpc);
  expect(root.querySelectorAll('select')).toHaveLength(4);
  root.querySelector('form').requestSubmit();
  await vi.waitFor(() => expect(root.textContent).toContain('Sheets saved.'));
  const [name, args] = rpc.mock.calls.find(([n]) => n === 'judge_config_save');
  expect(name).toBe('judge_config_save');
  expect(args).toMatchObject({
    p_org_id: 'o',
    p_event_id: 'e',
    p_role_map: pick,
    p_pass_hours: 12,
    p_pin_required: false,
  });
  expect(args.p_operation_id).toMatch(/^[0-9a-f-]{36}$/);
  expect(onSaved).toHaveBeenCalledOnce();
});

it('tells the organiser when passes are already issued, and does not report success', async () => {
  const rpc = vi.fn(async () => ({ data: null, error: { hint: 'config_locked' } }));
  const { root, onSaved } = mount(rpc);
  root.querySelector('form').requestSubmit();
  await vi.waitFor(() => expect(root.textContent).toContain('already issued'));
  expect(onSaved).not.toHaveBeenCalled();
  expect(root.textContent).not.toContain('Sheets saved.');
});

it('shows a setup saved earlier after a reload', async () => {
  const saved = {
    role_map: {
      sensory: 'sample_sensory_v1',
      technical: 'sample_technical_v1',
      head: 'sample_head_v1',
    },
  };
  const rpc = vi.fn(async (name) => ({
    data: name === 'judge_config_get' ? { config: saved } : { ok: true },
  }));
  const { root } = mount(rpc);
  await vi.waitFor(() => expect(root.textContent).toContain('already saved'));
  expect(root.querySelector('select[name=head]').value).toBe('sample_head_v1');
});
