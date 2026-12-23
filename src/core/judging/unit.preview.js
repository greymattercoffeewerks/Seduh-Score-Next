// Dev-only preview of the match screens with a fake database. ?night for the stage surface;
// ?step=open|progress|review picks the screen.
import '../../ui/tokens/components.css';
import './judgingControls.css';
import { mountJudgingUnit } from './unitSession.js';
import { SHEET_LIBRARY } from './sheetLibrary.js';

const params = new URLSearchParams(location.search);
if (params.has('night')) document.documentElement.setAttribute('data-surface', 'stage');
const step = params.get('step') ?? 'progress';
const subjects = [
  { key: 'left', label: 'Ada' },
  { key: 'right', label: 'Bo' },
];
const roles = ['head', 'sensory', 'sensory', 'technical', 'technical'];
const names = ['Mei', 'Raj', 'Lin', 'Sam', 'Ola'];
const passes = roles.map((role_key, i) => ({ seat: i + 1, judge_name: names[i], role_key }));
const all = step === 'review';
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
const answersFor = {
  head: (n) => ({ overall: n, workflow: n }),
  sensory: (n) => ({ aroma: n, flavour: n, aftertaste: n }),
  technical: (n) => ({ workflow: n, cleanliness: n, penalty: false }),
};
const sheets = passes.flatMap((p) =>
  subjects.map((s, i) => ({
    seat: p.seat,
    judge_name: p.judge_name,
    role_key: p.role_key,
    subject_key: s.key,
    answers: answersFor[p.role_key](5 + ((p.seat + i) % 3)),
  })),
);
const found = step === 'open' ? null : { id: 'u1', state: 'open', title: 'Final', subjects };
const client = {
  rpc: async (name) => {
    const data = {
      judge_unit_find: { unit: found },
      judge_list_passes: { rows: passes },
      judge_progress: {
        seats: passes.map((p) => ({ seat: p.seat, submitted: all || p.seat <= 3 })),
        done: all ? 5 : 3,
        total: 5,
        complete: all,
      },
      judge_config_get: { config },
      judge_review_sheets: { sheets },
    }[name];
    return { data: data ?? { ok: true } };
  },
};
const root = document.getElementById('root');
await mountJudgingUnit(root, {
  orgId: 'preview',
  eventId: 'preview',
  unit: { kind: 'match', id: 'm1', title: 'Final', subjects },
  client,
});
if (step === 'review')
  [...root.querySelectorAll('button')].find((b) => b.textContent === 'Review sheets').click();
