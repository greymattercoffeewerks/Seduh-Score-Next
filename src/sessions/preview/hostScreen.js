// The host's screen: controls during the night, a dashboard when it ends. Reads the full state because the host is the
// one person allowed to; named buying answers still follow the guest's share tick (namedBuyers).
import { el } from '../../core/dom.js';
import { buildTable } from '../table.js';
import { infoText, DETAIL_FIELDS } from '../sampleInfo.js';
import { sampleResults, namedBuyers, lockedCounts } from '../tally.js';
import { SCALES } from '../scales.js';
import { MAX_SAMPLES_SETTING } from '../limits.js';
import { cupList, cupRow, facts, setupFields, setupGrid, stepHead } from '../setupLayout.js';

function btn(text, onClick, className = '', disabled = false) {
  const b = el('button', { className: `act ${className}`.trim(), text, attrs: { type: 'button' } });
  b.disabled = disabled;
  b.addEventListener('click', onClick);
  return b;
}

function select(label, value, options, onChange) {
  const s = el(
    'select',
    { attrs: { 'aria-label': label } },
    options.map(([v, t]) => {
      const o = el('option', { text: t, attrs: { value: String(v) } });
      if (String(v) === String(value)) o.selected = true;
      return o;
    }),
  );
  s.addEventListener('change', () => onChange(s.value));
  return el('label', { className: 'field' }, [el('span', { className: 'muted', text: label }), s]);
}

function cupInfoList(state) {
  return el(
    'ul',
    { className: 'info' },
    state.samples.map((s) => el('li', { text: `${s.id}: ${infoText(s) || 'no details'}` })),
  );
}

// One row per cup. Saved when the field loses focus (not on every key, which would redraw the screen under the host's
// cursor). Everything here is optional: leave it blank and it is never shown.
function cupForm(store, state) {
  const field = (sample, label, value, onSave) => {
    const input = el('input', {
      attrs: {
        type: 'text',
        'aria-label': `Cup ${sample.id}: ${label}`,
        maxlength: '80',
        value: value ?? '',
      },
    });
    input.addEventListener('change', () => onSave(input.value));
    return el('label', { className: 'field' }, [
      el('span', { className: 'muted', text: label }),
      input,
    ]);
  };
  return cupList(
    state.samples.map((s) =>
      cupRow(
        s.id,
        field(s, 'Name', s.revealName, (v) => store.editSample(s.id, { revealName: v })),
        DETAIL_FIELDS.map(({ key, label }) =>
          field(s, label, s.details?.[key], (v) =>
            store.editSample(s.id, { details: { [key]: v } }),
          ),
        ),
      ),
    ),
  );
}

export function renderHost(store, root) {
  root.replaceChildren();
  const state = store.get();
  const host = store.host();
  const wrap = el('div', { className: 'host' });
  root.append(wrap);
  wrap.append(
    el('header', { className: 'host-band band' }, [
      buildTable(12, Math.min(12, Object.keys(state.guests).length)),
      el('div', { className: 'brand', text: 'Seduh Sessions · Host' }),
      el('h1', { text: state.name }),
    ]),
  );

  const cupsNote = el('p', {
    className: 'muted',
    text:
      state.mode === 'open'
        ? 'Open: guests see these details while they taste. A blank detail is simply not shown.'
        : 'Blind: guests and the projector see none of this until the reveal. A blank detail is simply not shown.',
  });
  const controls = el('div', {}, [stepHead(3, 'Run the night')]);
  const row = el('div', { className: 'row' });
  row.append(
    btn('Start tasting', () => store.start(), 'primary', state.phase !== 'lobby'),
    btn(
      'Open next cup',
      () => store.openNext(),
      '',
      state.phase !== 'tasting' ||
        state.pace === 'open' ||
        state.current >= state.samples.length - 1,
    ),
    btn('Other guests answer', () => store.othersAnswer(), '', state.phase !== 'tasting'),
    btn(
      'Reveal',
      () => store.reveal(),
      'primary',
      state.phase !== 'tasting' || state.current < state.samples.length - 1,
    ),
    btn('End night', () => store.end(), '', state.phase !== 'revealed'),
    btn('Start over', () => store.reset(), 'quiet'),
  );
  controls.append(
    row,
    el('p', {
      className: 'muted',
      text: `Now: ${state.phase}. ${Object.keys(state.guests).length} guests joined.`,
    }),
  );
  if (state.phase === 'tasting') {
    const counts = lockedCounts(state);
    controls.append(
      el('p', {
        text: state.samples
          .map((s, i) =>
            i <= state.current ? `Cup ${s.id}: ${counts[s.id]} locked` : `Cup ${s.id}: not open`,
          )
          .join(' · '),
      }),
    );
  }
  const planFacts = facts([
    ['Plan', host.tier === 'session' ? 'Paid session' : 'Community (free)'],
    ['Guests up to', String(state.limits.guests)],
    ['Cups', `${state.samples.length} of ${state.limits.samples}`],
    ['Own look', state.limits.ownLook ? 'On' : 'Name only'],
  ]);
  wrap.append(
    setupGrid(
      [
        el('section', {}, [
          stepHead(
            1,
            'Set up the night (preview)',
            'How guests score, and what they see while they taste.',
          ),
          setupFields([
            select(
              'Plan',
              host.tier,
              [
                ['community', 'Community (free)'],
                ['session', 'Paid session'],
              ],
              (v) => store.configure({ tier: v }),
            ),
            select(
              'Scoring',
              host.scale,
              Object.values(SCALES).map((s) => [s.id, s.label]),
              (v) => store.configure({ scale: v }),
            ),
            select(
              'Samples',
              host.sampleCount,
              [1, 2, 3, 4, 6, 8, 12, MAX_SAMPLES_SETTING].map((n) => [n, String(n)]),
              (v) => store.configure({ sampleCount: Number(v) }),
            ),
            select(
              'Cup details',
              host.mode,
              [
                ['blind', 'Blind: hidden until the reveal'],
                ['open', 'Open: guests see them while tasting'],
              ],
              (v) => store.configure({ mode: v }),
            ),
            select(
              'Cup order',
              host.pace,
              [
                ['guided', 'Host opens cups one by one'],
                ['open', 'All cups open at once'],
              ],
              (v) => store.configure({ pace: v }),
            ),
            select(
              'Buying question',
              host.askBuy ? 'on' : 'off',
              [
                ['on', 'On'],
                ['off', 'Off'],
              ],
              (v) => store.configure({ askBuy: v === 'on' }),
            ),
          ]),
        ]),
        el('section', {}, [
          stepHead(
            2,
            'Your cups',
            'Every detail is optional. A blank one is never shown to guests.',
          ),
          state.phase === 'lobby' ? cupForm(store, state) : cupInfoList(state),
          cupsNote,
        ]),
      ],
      [el('section', {}, [stepHead(null, 'Plan'), planFacts]), controls],
    ),
  );
  if (state.phase === 'revealed' || state.phase === 'ended') wrap.append(dashboard(state));
}

function dashboard(state) {
  const results = sampleResults(state);
  const guests = Object.entries(state.guests);
  const shared = guests.filter(([, g]) => g.shareContact).length;
  const finished = guests.filter(([id]) =>
    state.samples.every((s) => state.answers[id][s.id]),
  ).length;
  const kpi = (n, l) =>
    el('div', { className: 'kpi' }, [
      el('div', { className: 'kpi-n', text: String(n) }),
      el('div', { className: 'muted', text: l }),
    ]);
  const panel = el('div', { className: 'block' }, [
    el('h2', { text: 'After the night (sample data)' }),
  ]);
  panel.append(
    el('div', { className: 'kpis' }, [
      kpi(guests.length, 'Guests joined'),
      kpi(finished, 'Finished every cup'),
      kpi(shared, 'Shared their email with you'),
    ]),
  );

  const table = el('table', {}, []);
  const head = [
    'Cup',
    'Revealed as',
    state.scale === 'reaction' ? 'Liked' : 'Average',
    ...(state.askBuy ? ['Would buy a bag'] : []),
    'Top tastes',
  ];
  table.append(
    el(
      'tr',
      {},
      head.map((h) => el('th', { text: h })),
    ),
  );
  for (const r of results) {
    table.append(
      el('tr', {}, [
        el('td', { text: r.id }),
        el('td', { text: r.revealName }),
        el('td', {
          text: !r.answered
            ? 'no answers'
            : state.scale === 'reaction'
              ? `${r.percentLiked}%`
              : String(r.average),
        }),
        ...(r.buy
          ? [el('td', { text: `${r.buy.yes} yes · ${r.buy.maybe} maybe · ${r.buy.no} no` })]
          : []),
        el('td', { text: r.topTags.map((t) => t.tag).join(', ') || '-' }),
      ]),
    );
  }
  panel.append(el('h3', { text: 'The coffees' }), el('div', { className: 'scroll' }, [table]));

  const buyers = namedBuyers(state);
  panel.append(el('h3', { text: 'Guests who shared their details' }));
  if (!state.limits.contactList)
    panel.append(
      el('p', { className: 'muted', text: 'The contact list is part of the paid session.' }),
    );
  else if (buyers.length === 0)
    panel.append(
      el('p', {
        className: 'muted',
        text: 'No guest shared their details, or the buying question is off.',
      }),
    );
  else {
    const t = el('table', {}, [
      el(
        'tr',
        {},
        ['Nickname', 'Email', ...state.samples.map((s) => `Would buy ${s.id}`)].map((h) =>
          el('th', { text: h }),
        ),
      ),
    ]);
    for (const b of buyers)
      t.append(
        el('tr', {}, [
          el('td', { text: b.nickname }),
          el('td', { text: b.contact }),
          ...state.samples.map((s) => el('td', { text: b.buys[s.id] ?? '-' })),
        ]),
      );
    panel.append(
      el('div', { className: 'scroll' }, [t]),
      el('p', {
        className: 'muted',
        text: 'Coffee totals above are anonymous. This list shows only guests who ticked the share box.',
      }),
    );
  }
  return panel;
}
