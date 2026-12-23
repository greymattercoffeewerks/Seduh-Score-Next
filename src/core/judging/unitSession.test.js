// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { mountJudgingUnit } from './unitSession.js';
import { SHEET_LIBRARY } from './sheetLibrary.js';

const strip = (sheet) =>
  Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== 'title'));
const config = {
  definitions: SHEET_LIBRARY.map(strip),
  role_map: {
    sensory: 'sample_sensory_v1',
    technical: 'sample_technical_v1',
    head: 'sample_head_v1',
  },
};
const unit = { kind: 'match', id: 'm1', title: 'Final', subjects: [{ key: 'left', label: 'Ada' }] };
const passes = [
  { seat: 1, judge_name: 'Mei', role_key: 'head' },
  { seat: 2, judge_name: 'Raj', role_key: 'sensory' },
];
const sheet = (seat, role_key, answers) => ({
  seat,
  judge_name: 'J' + seat,
  role_key,
  subject_key: 'left',
  answers,
});

// A small fake of the database doors, keeping just the state the screens read.
function fake({ found = null, complete = false, sheets = [] } = {}) {
  const state = { found };
  const rpc = vi.fn(async (name, args) => {
    const ok = (data) => ({ data });
    switch (name) {
      case 'judge_unit_find':
        return ok({ unit: state.found });
      case 'judge_unit_open':
        state.found = { id: 'u1', state: 'open', title: args.p_title, subjects: args.p_subjects };
        return ok({ unit_id: 'u1' });
      case 'judge_list_passes':
        return ok({ rows: passes });
      case 'judge_progress':
        return ok({
          seats: [
            { seat: 1, submitted: complete },
            { seat: 2, submitted: true },
          ],
          done: complete ? 2 : 1,
          total: 2,
          complete,
        });
      case 'judge_unit_lock':
        state.found = { ...state.found, state: 'locked' };
        return ok({ ok: true });
      case 'judge_config_get':
        return ok({ config });
      case 'judge_review_sheets':
        return ok({ sheets });
      case 'judge_unit_mark_confirmed':
        state.found = { ...state.found, state: 'confirmed' };
        return ok({ ok: true });
      default:
        return { error: { hint: 'unknown' } };
    }
  });
  return { rpc, state };
}
function mount(client, extra = {}) {
  const root = document.createElement('main');
  document.body.append(root);
  const promise = mountJudgingUnit(root, { orgId: 'o', eventId: 'e', unit, client, ...extra });
  const find = (text) => [...root.querySelectorAll('button')].find((b) => b.textContent === text);
  return { root, find, promise };
}
const idle = (root) => vi.waitFor(() => expect(root.textContent).not.toContain('Updating…'));

it("offers to open a match that was never opened, and opens it with the format's own key", async () => {
  const db = fake();
  const { root, find, promise } = mount(db);
  await promise;
  await idle(root);
  expect(root.textContent).toContain('Ada');
  find('Open this match for judging').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Open for judging'));
  const open = db.rpc.mock.calls.find(([name]) => name === 'judge_unit_open')[1];
  expect(open).toMatchObject({
    p_org_id: 'o',
    p_event_id: 'e',
    p_unit_kind: 'match',
    p_unit_id: 'm1',
    p_title: 'Final',
  });
  expect(root.textContent).toContain('1 of 2 in');
});

it('shows who has submitted and shows no points while a judge is missing; Review stays off', async () => {
  const { root, find, promise } = mount(
    fake({ found: { id: 'u1', state: 'open', title: 'Final', subjects: unit.subjects } }),
  );
  await promise;
  await idle(root);
  expect(root.textContent).toContain('Mei');
  expect(root.textContent).toContain('Scoring…');
  expect(root.textContent).toContain('Submitted');
  expect(root.textContent).not.toMatch(/total|points:/i);
  expect(find('Review sheets').disabled).toBe(true);
  expect(root.textContent).toContain('Review unlocks when all 2 judges have submitted.');
  expect(find('Review sheets').getAttribute('aria-describedby')).toBe('judge-review-hint');
  expect(root.textContent).toContain(
    'head judge can reopen a sheet once every judge has scored every contestant',
  );
});

it('stops scoring on request', async () => {
  const db = fake({ found: { id: 'u1', state: 'open', title: 'Final', subjects: unit.subjects } });
  const { root, find, promise } = mount(db);
  await promise;
  await idle(root);
  find('Stop scoring').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Scoring stopped'));
  expect(find('Stop scoring')).toBeUndefined();
  // announced, and focus lands on the new heading rather than a removed button
  expect(root.querySelector('[role=status]').textContent).toBe('Scoring stopped.');
  expect(document.activeElement.tagName).toBe('H2');
});

it('a confirmed match offers nothing to change', async () => {
  const { root, find, promise } = mount(
    fake({
      complete: true,
      found: { id: 'u1', state: 'confirmed', title: 'Final', subjects: unit.subjects },
    }),
  );
  await promise;
  await idle(root);
  expect(root.textContent).toContain('Confirmed');
  expect(find('Review sheets')).toBeUndefined();
  expect(find('Stop scoring')).toBeUndefined();
});

it('reviews, shows totals per sheet, and confirms through judge_unit_mark_confirmed', async () => {
  const sheets = [
    sheet(2, 'sensory', { aroma: 4, flavour: 4, aftertaste: 4 }),
    sheet(1, 'head', { overall: 5, workflow: 5 }),
  ];
  const db = fake({
    complete: true,
    sheets,
    found: { id: 'u1', state: 'locked', title: 'Final', subjects: unit.subjects },
  });
  const onConfirmed = vi.fn();
  const { root, find, promise } = mount(db, { onConfirmed });
  await promise;
  await idle(root);
  find('Review sheets').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Review and confirm'));
  expect(root.textContent).toContain('12 from 1 judge (up to 24 each)');
  expect(root.textContent).toContain('10 from 1 judge (up to 16 each)');
  expect(root.textContent).toContain('cannot be reopened');
  expect(root.textContent).toContain('Nothing is published');
  find('Confirm these sheets').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Confirmed.'));
  expect(db.rpc.mock.calls.filter(([name]) => name === 'judge_unit_mark_confirmed')).toHaveLength(
    1,
  );
  expect(onConfirmed).toHaveBeenCalledOnce();
});

it('cannot confirm a match whose sheet cannot be scored', async () => {
  const sheets = [sheet(2, 'sensory', { aroma: 99 })];
  const db = fake({
    complete: true,
    sheets,
    found: { id: 'u1', state: 'locked', title: 'Final', subjects: unit.subjects },
  });
  const { root, find, promise } = mount(db);
  await promise;
  await idle(root);
  find('Review sheets').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Review and confirm'));
  expect(find('Confirm these sheets').disabled).toBe(true);
  expect(root.textContent).toContain('could not be scored');
});

it('says the sheets are not set up when the database says so', async () => {
  const db = fake();
  const original = db.rpc.getMockImplementation();
  db.rpc.mockImplementation(async (name, args) =>
    name === 'judge_unit_open'
      ? { data: null, error: { hint: 'config_missing' } }
      : original(name, args),
  );
  const { root, find, promise } = mount(db);
  await promise;
  await idle(root);
  find('Open this match for judging').click();
  await vi.waitFor(() => expect(root.textContent).toContain('Set up the score sheets first.'));
});
