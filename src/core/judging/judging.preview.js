// Load shared controls before the screen modules and their local styles.
import '../../ui/tokens/components.css';
import { judgePhone } from './judgePhone.js';
import { organiserPanel } from './organiserPanel.js';
import { el } from '../dom.js';

const definition = {
  key: 'practice',
  version: 1,
  roles: ['reviewer'],
  lines: [
    { key: 'balance', label: 'Balance', kind: 'points', min: 0, max: 10, step: 1 },
    {
      key: 'finish',
      label: 'Finish',
      kind: 'choice',
      options: [
        { key: 'short', label: 'Short', points: 1 },
        { key: 'long', label: 'Long', points: 2 },
      ],
    },
    { key: 'penalty', label: 'Apply a penalty?', kind: 'flag', points_if_yes: -1 },
    { key: 'comment', label: 'Comments', kind: 'note', required: false, max_length: 120 },
  ],
};
for (const host of document.querySelectorAll('.pair')) {
  const phone = el('div'),
    panel = el('div');
  host.append(phone, panel);
  const rows = [
    {
      seat: 1,
      name: 'Ari Lim',
      roleLabel: 'Reviewer',
      passState: 'claimed',
      deviceState: 'approved',
      submitted: false,
    },
    {
      seat: 2,
      name: 'Robin Lee',
      roleLabel: 'Reviewer',
      passState: 'claimed',
      deviceState: 'pending',
      submitted: false,
    },
    {
      seat: 3,
      name: 'Sam Tan',
      roleLabel: 'Head judge',
      passState: 'claimed',
      deviceState: 'approved',
      submitted: true,
    },
  ];
  function showPanel() {
    function update(seat, changes) {
      Object.assign(
        rows.find((r) => r.seat === seat),
        changes,
      );
      showPanel();
    }
    panel.replaceChildren(
      organiserPanel(
        { isTest: true, rows, allIn: false },
        {
          onApprove: (seat) => update(seat, { deviceState: 'approved' }),
          onRevoke: (seat) => update(seat, { passState: 'revoked', deviceState: 'dropped' }),
        },
      ),
    );
  }
  function showPhone(answers, status) {
    phone.replaceChildren(
      judgePhone(
        {
          isTest: true,
          judgeName: 'Ari Lim',
          roleLabel: 'Reviewer',
          unitTitle: 'Practice round',
          subjects: [{ key: 'a', label: 'Sample A' }],
          definition,
          answers,
          status,
        },
        {
          onSubmit: ({ answers }) => {
            rows[0].submitted = true;
            showPhone(answers, 'submitted');
            showPanel();
          },
        },
      ),
    );
  }
  showPhone({ balance: 6, finish: 'long', penalty: false }, 'draft');
  showPanel();
}
