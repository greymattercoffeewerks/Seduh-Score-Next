// @vitest-environment jsdom
import { it, expect, vi, afterEach } from 'vitest';
import { mountJudgePhone } from './phoneSession.js';
import { JudgeDoorError } from './judgeDoor.js';
import { def, answers } from './judging.fixture.js';

const root = document.createElement('main');
afterEach(() => root.remove());
const find = (text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes(text));
async function click(text) {
  find(text).click();
  await vi.waitFor(() => expect(root.textContent).not.toContain('Sending…'), { interval: 1 });
}
const failure = (code) => new JudgeDoorError(code);
async function setup({ state = 'ready', role = 'judge', unitState = 'open', claimError } = {}) {
  document.body.append(root);
  const model = {
    state,
    judge: { name: 'Lee', seat: 1, role_key: role, role_label: role },
    device: { label: 'Phone 123456' },
    event: { title: 'Practice', is_test: true },
  };
  const unit = {
    title: 'Round',
    state: unitState,
    unit_id: 'u',
    subjects: [{ key: 'a', label: 'Cup A' }],
    definition: def,
    own: { a: { state: 'draft', answers } },
    sheets: [{ answers: { comment: 'OTHER' } }],
  };
  let work = { seq: 0, pending: {} };
  const door = {
    read: () => structuredClone(work),
    write: (data) => {
      work = structuredClone(data);
    },
    claim: vi.fn().mockResolvedValue(model),
    me: vi.fn().mockResolvedValue({
      ...model,
      state: 'ready',
      units: [unit],
      otherSeats: [{ name: 'Another judge' }],
      total: 974,
    }),
    saveDraft: vi.fn().mockResolvedValue({ saved: true, client_seq: 1 }),
    submit: vi.fn().mockResolvedValue({ submitted: true, version: 1 }),
    reopen: vi.fn().mockResolvedValue({ ok: true }),
  };
  if (claimError) door.claim.mockRejectedValueOnce(failure(claimError));
  await mountJudgePhone(root, door);
  return { door, unit };
}
it('requires confirmation and approval, then renders own fields only', async () => {
  const { door } = await setup({ state: 'waiting_for_approval' });
  expect(root.textContent).toContain('TEST EVENT');
  expect(door.me).not.toHaveBeenCalled();
  await click('This is me');
  expect(root.textContent).toContain('Phone 123456');
  door.me.mockRejectedValueOnce(failure('device_not_approved'));
  await click('Check approval');
  expect(root.querySelector('input')).toBeNull();
  await click('Check approval');
  expect(root.querySelector('textarea').value).toBe(answers.comment);
  expect(root.outerHTML).not.toMatch(/Another judge|974|OTHER|Reopen/);
});
it('keeps local edits across a rescan and saves a partial draft', async () => {
  const { door } = await setup();
  await click('This is me');
  const input = root.querySelector('input');
  input.value = '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  expect(root.textContent).toContain('Not sent yet');
  await mountJudgePhone(root, door);
  await click('This is me');
  expect(root.querySelector('input').value).toBe('');
  await click('Save draft');
  expect(door.saveDraft.mock.calls[0][0].answers).not.toHaveProperty('body');
  expect(root.textContent).toContain('Draft saved');
});
it('retries the same submit after a lost reply without claiming success', async () => {
  const { door } = await setup();
  await click('This is me');
  door.submit.mockRejectedValueOnce(failure('offline'));
  await click('Send my scores');
  expect(root.textContent).toContain('Not sent yet');
  expect(root.textContent).not.toContain('Submitted');
  await mountJudgePhone(root, door);
  await click('This is me');
  expect(root.querySelector('input').disabled).toBe(true);
  await click('Retry');
  expect(door.submit.mock.calls[1]).toEqual(door.submit.mock.calls[0]);
  expect(door.submit.mock.calls[0][0]).toEqual({
    unit_id: 'u',
    subject_key: 'a',
    answers,
    operation_id: expect.any(String),
  });
  expect(root.textContent).toContain('Submitted');
  expect(find('Send my scores')).toBeUndefined();
});
it('leaves an invalid submit editable and locks a closed unit', async () => {
  const { door, unit } = await setup();
  await click('This is me');
  door.submit.mockRejectedValueOnce(failure('sheet_invalid'));
  await click('Send my scores');
  expect(root.querySelector('input').disabled).toBe(false);
  unit.state = 'locked';
  await click('Refresh');
  expect(root.querySelector('input').disabled).toBe(true);
  expect(root.textContent).toContain('Locked');
});
it('clears the sheet on expiry and offers no identity details', async () => {
  const { door } = await setup();
  await click('This is me');
  door.me.mockRejectedValueOnce(failure('pass_unavailable'));
  await click('Refresh');
  expect(root.textContent).toBe('TEST EVENTPass unavailable. Ask the organiser for help.');
  expect(root.querySelector('input')).toBeNull();
});
it('offers a short wait and claim retry on 429', async () => {
  await setup({ claimError: 'rate_limited' });
  expect(root.textContent).toContain('wait a minute');
  await click('Retry');
  expect(find('This is me')).toBeTruthy();
});
it('head can request a reopen by seat and subject without seeing other sheets', async () => {
  const { door, unit } = await setup({ role: 'head' });
  await click('This is me');
  expect(root.outerHTML).not.toMatch(/Another judge|974|OTHER/);
  const enter = () => {
    root.querySelector('[name=seat]').value = '2';
    root.querySelector('[name=reason]').value = '  Correction  ';
  };
  enter();
  door.reopen.mockRejectedValueOnce(failure('grant_required'));
  await click('Reopen sheet');
  expect(root.textContent).toContain('ask the organiser');
  expect(door.reopen).toHaveBeenCalledWith({
    seat: 2,
    subject_key: 'a',
    unit_id: 'u',
    reason: 'Correction',
    operation_id: expect.any(String),
  });
  enter();
  unit.state = 'confirmed';
  await click('Reopen sheet');
  expect(root.textContent).toContain('Sheet reopened.');
  expect(find('Reopen sheet')).toBeUndefined();
});
it('keeps subject drafts separate and uses the latest changes on retry', async () => {
  const { door, unit } = await setup();
  unit.subjects.push({ key: 'b', label: 'Cup B' });
  await click('This is me');
  door.saveDraft.mockRejectedValueOnce(failure('offline'));
  await click('Save draft');
  const input = root.querySelector('input');
  input.value = '7';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await click('Retry Cup A');
  expect(door.saveDraft.mock.calls[1][0]).toMatchObject({ subject_key: 'a', answers: { body: 7 } });
  expect(root.querySelectorAll('input')[1].value).toBe('');
});
it('retries an uncertain reopen with its original operation id', async () => {
  const { door } = await setup({ role: 'head' });
  await click('This is me');
  root.querySelector('[name=seat]').value = '2';
  root.querySelector('[name=reason]').value = 'Correction';
  door.reopen.mockRejectedValueOnce(failure('offline'));
  await click('Reopen sheet');
  expect(find('Reopen sheet')).toBeUndefined();
  await click('Retry reopening');
  expect(door.reopen.mock.calls[1]).toEqual(door.reopen.mock.calls[0]);
});
