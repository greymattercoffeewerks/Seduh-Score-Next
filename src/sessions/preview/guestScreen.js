// The guest's phone. Reads guestView() only, so nothing can show before the reveal that the view does not carry.
import { el } from '../../core/dom.js';
import { redrawKeepingCaret } from './keepTyping.js';
import { buildTable } from '../table.js';
import { SCALES } from '../scales.js';
import { MAX_OWN_DESCRIPTORS, cleanOwnDescriptor } from '../descriptors.js';

const ERRORS = {
  nickname_required: 'Pick a nickname first.',
  guests_full: 'This session is full.',
  session_full: 'This session is full.',
  too_fast: 'Lots of people are joining at once. Try again in a moment.',
  session_ended: 'This session has ended.',
  not_found: 'That code does not match a session.',
  offline: 'No connection. Your answer is not saved yet. Tap again when you are back online.',
  wrong_phase: 'The host has moved on, so that cup is closed.',
  sample_not_open: 'That cup is not open yet.',
};

function on(text, onClick, className) {
  const b = el('button', { className: `act ${className}`.trim(), text, attrs: { type: 'button' } });
  b.addEventListener('click', onClick);
  return b;
}

// A poll only ever changes how many guests have joined (the table in the banner). That must never rebuild a form
// somebody is typing in, so when nothing the guest's own screen shows has changed, only the table is redrawn. When
// something real changed (a cup opened, the reveal) or the guest tapped something (`force`), the screen is rebuilt from
// `ui`: every handler reads `ui`, not an element, so a rebuild loses no text, pick or word.
export function renderGuest(store, root, ui, { force = false } = {}) {
  const c = store.chrome();
  const key = JSON.stringify([store.guestView(), { ...c, joined: 0 }]);
  if (!force && root.dataset.guestKey === key && root.querySelector('.phone-banner')) {
    const old = root.querySelector('.phone-banner .table-motif');
    old?.replaceWith(joinTable(c));
    return;
  }
  root.dataset.guestKey = key;
  redrawKeepingCaret(root, () => drawGuest(store, root, ui));
}

function joinTable(c) {
  return buildTable(
    12,
    c.joined === 0 ? 0 : Math.max(1, Math.round((12 * c.joined) / c.guestLimit)),
  );
}

function drawGuest(store, root, ui) {
  root.replaceChildren();
  const c = store.chrome();
  const phone = el('div', { className: 'phone' });
  const banner = el('div', { className: 'phone-banner band' }, [
    joinTable(c),
    el('div', { className: 'logo', text: c.ownLook ? 'KL' : '' }),
    el('div', {}, [
      el('div', { className: 'phone-title', text: c.name }),
      el('div', { className: 'muted', text: c.subtitle }),
    ]),
  ]);
  phone.append(banner);
  const body = el('div', { className: 'phone-body' });
  phone.append(body);
  root.append(phone);

  if (c.problem) {
    body.append(el('p', { text: ERRORS[c.problem] ?? 'This session could not be loaded.' }));
    return null;
  }
  const view = store.guestView();
  if (!view) return renderJoin(store, body, ui);
  if (view.phase === 'lobby') {
    body.append(
      el('p', { text: `Welcome, ${view.nickname}. The host will start soon.` }),
      ...(c.lobbyHint ? [el('p', { className: 'muted', text: c.lobbyHint })] : []),
    );
    return null;
  }
  if (view.phase === 'tasting')
    return renderTasting(store, body, view, ui, () =>
      renderGuest(store, root, ui, { force: true }),
    );
  return renderReveal(store, body, view, c);
}

function renderJoin(store, body, ui) {
  const nick = el('input', {
    attrs: {
      type: 'text',
      'aria-label': 'Your nickname',
      placeholder: 'Your nickname',
      maxlength: '24',
      value: ui.nick ?? store.chrome().nickDefault ?? '',
      'data-field': 'nick',
    },
  });
  nick.addEventListener('input', () => (ui.nick = nick.value));
  const tick = el('input', { attrs: { type: 'checkbox', id: 'share' } });
  tick.checked = Boolean(ui.share);
  tick.addEventListener('change', () => (ui.share = tick.checked));
  const contact = el('input', {
    attrs: {
      type: 'email',
      'data-field': 'contact',
      'aria-label': 'Your email, for the host',
      placeholder: 'Your email',
      maxlength: '120',
      value: ui.contact ?? store.chrome().contactDefault ?? '',
    },
  });
  contact.addEventListener('input', () => (ui.contact = contact.value));
  const msg = el('p', { className: 'error', attrs: { role: 'alert' } });
  const join = on(
    'Join the tasting',
    async () => {
      const chrome = store.chrome();
      const err = await store.join(
        ui.nick ?? chrome.nickDefault ?? '',
        Boolean(ui.share),
        ui.share ? (ui.contact ?? chrome.contactDefault ?? '') : '',
      );
      if (err) msg.textContent = ERRORS[err] ?? 'Could not join.';
    },
    'primary',
  );
  body.append(
    el('p', { text: 'Scan, pick a nickname, and taste. No account needed.' }),
    el('label', { className: 'field' }, [
      el('span', { className: 'muted', text: 'Nickname (shown on the big screen)' }),
      nick,
    ]),
    el('label', { className: 'tickrow' }, [
      tick,
      el('span', {
        text: `Share my email with the host so they can send my results and future nights. Optional. Only the host sees it.`,
      }),
    ]),
    el('label', { className: 'field' }, [
      el('span', { className: 'muted', text: 'Email for the host (only if you ticked the box)' }),
      contact,
    ]),
    ...(store.chrome().canSave
      ? [
          el('p', {
            className: 'muted',
            text: 'Already have a Seduh ID? Sign in and this night is saved to it for you.',
          }),
        ]
      : []),
    msg,
    join,
  );
  return null;
}

function renderTasting(store, body, view, ui, redraw) {
  const open = view.samples.slice(0, view.current + 1);
  const todo = open.filter((id) => !view.mine[id]);
  const openPace = view.pace === 'open';
  body.append(
    el('div', {
      className: 'muted',
      text: openPace
        ? 'All cups are open. Taste them in any order.'
        : `Cup ${view.current + 1} of ${view.samples.length} is open`,
    }),
  );
  if (todo.length === 0) {
    body.append(
      el('p', {
        text: openPace
          ? 'All cups locked. Waiting for the reveal.'
          : 'All open cups locked. Waiting for the host to open the next one.',
      }),
      // Only the sample preview has a Host tab to point at; a real guest has no such thing.
      ...(store.chrome().lobbyHint
        ? [
            el('p', {
              className: 'muted',
              text: openPace
                ? 'Use the Host tab to reveal.'
                : 'Use the Host tab to open the next cup or reveal.',
            }),
          ]
        : []),
    );
    return null;
  }
  if (openPace && !todo.includes(ui.pick)) ui.pick = todo[0];
  const id = openPace ? ui.pick : todo[0];
  if (openPace) {
    const picker = el('div', { className: 'choices' });
    for (const cup of open)
      picker.append(
        choice(
          view.mine[cup] ? `${cup} done` : cup,
          cup === id,
          () => {
            if (!view.mine[cup]) {
              ui.pick = cup;
              redraw();
            }
          },
          'num',
        ),
      );
    body.append(
      el('div', { className: 'box' }, [
        el('div', { className: 'muted', text: 'Pick a cup' }),
        picker,
      ]),
    );
  }
  ui.draft ??= {};
  const d = (ui.draft[id] ??= { score: null, tags: [], buy: null });
  body.append(el('div', { className: 'cup', text: `Cup ${id}` }));
  const about = view.info?.[id] ?? [];
  if (about.length > 0) body.append(infoList(about));
  const group = (title, children) =>
    el('div', { className: 'box' }, [el('div', { className: 'muted', text: title }), ...children]);

  const scoreRow = el('div', { className: 'choices' });
  if (view.scale === 'reaction') {
    for (const o of SCALES.reaction.options)
      scoreRow.append(
        choice(o.label, d.score === o.value, () => {
          d.score = o.value;
          redraw();
        }),
      );
  } else {
    for (let n = 1; n <= 10; n += 1)
      scoreRow.append(
        choice(
          String(n),
          d.score === n,
          () => {
            d.score = n;
            redraw();
          },
          'num',
        ),
      );
  }
  body.append(group('How was it?', [scoreRow]));

  const tags = el('div', { className: 'words' });
  const all = [...view.descriptors, ...d.tags.filter((t) => !view.descriptors.includes(t))];
  for (const t of all)
    tags.append(
      choice(
        t,
        d.tags.includes(t),
        () => {
          d.tags = d.tags.includes(t) ? d.tags.filter((x) => x !== t) : [...d.tags, t];
          redraw();
        },
        'word',
      ),
    );
  const own = el('input', {
    attrs: {
      type: 'text',
      'aria-label': 'Add your own word',
      placeholder: '+ my own word',
      maxlength: '24',
      'data-field': 'own',
      value: ui.own ?? '',
    },
  });
  own.addEventListener('input', () => (ui.own = own.value));
  own.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const word = cleanOwnDescriptor(ui.own ?? '');
    const ownCount = d.tags.filter((t) => !view.descriptors.includes(t)).length;
    if (word && ownCount < MAX_OWN_DESCRIPTORS && !d.tags.includes(word)) {
      d.tags = [...d.tags, word];
      ui.own = '';
      redraw();
    }
  });
  body.append(group('Tastes like (tap any)', [tags, own]));

  if (view.askBuy) {
    const row = el('div', { className: 'choices' });
    for (const [v, label] of [
      ['yes', 'Yes'],
      ['maybe', 'Maybe'],
      ['no', 'No'],
    ])
      row.append(
        choice(label, d.buy === v, () => {
          d.buy = v;
          redraw();
        }),
      );
    body.append(group('Would you buy a bag of this?', [row]));
  }
  const lockMsg = el('p', { className: 'error', attrs: { role: 'alert' } });
  const lock = on(
    `Lock Cup ${id}`,
    async () => {
      lockMsg.textContent = '';
      const err = await store.answer(id, { score: d.score, tags: d.tags, buy: d.buy });
      if (err) {
        // The answer was not saved: keep what the guest picked so a second tap can try again.
        lockMsg.textContent =
          ERRORS[err] ?? 'Could not save that. Check your connection and tap again.';
        return;
      }
      delete ui.draft[id];
    },
    'primary',
  );
  if (d.score == null) {
    lock.disabled = true;
    lock.textContent = 'Pick how it was to lock';
  }
  body.append(lockMsg, lock);
  return null;
}

function choice(label, active, onClick, extra = '') {
  const b = el('button', {
    className: `choice ${extra} ${active ? 'on' : ''}`.trim(),
    text: label,
    attrs: { type: 'button', 'aria-pressed': String(active) },
  });
  b.addEventListener('click', onClick);
  return b;
}

function renderReveal(store, body, view, c) {
  body.append(el('div', { className: 'cup', text: 'The reveal' }));
  for (const r of view.results) {
    const mine = view.mine[r.id];
    const line = !r.answered
      ? 'No answers yet'
      : view.scale === 'reaction'
        ? `${r.percentLiked}% of the room liked it`
        : `Room average ${r.average}`;
    const yours = mine
      ? view.scale === 'reaction'
        ? `You said: ${labelOf(mine.score)}`
        : `You gave it ${mine.score}`
      : 'You did not answer this one';
    body.append(
      el('div', { className: 'box' }, [
        el('div', { className: 'muted', text: `Cup ${r.id} was` }),
        el('div', { className: 'reveal-name', text: r.revealName || `Cup ${r.id}` }),
        infoList(r.info.filter((l) => l.label !== 'Name')),
        el('div', {
          className: 'muted',
          text: [r.revealNote, line, yours].filter(Boolean).join(' · '),
        }),
      ]),
    );
  }
  if (!c.canSave)
    body.append(
      el('div', { className: 'box' }, [
        el('div', {
          className: 'muted',
          text: 'Saving a night to your Seduh ID is not connected yet.',
        }),
      ]),
    );
  else if (store.saved())
    body.append(
      el('div', { className: 'box accent' }, [
        el('b', { text: 'Saved to your Seduh ID (sample)' }),
        el('div', {
          className: 'muted',
          text: 'Private. Only you see it. In the real product this adds it to Sessions I attended.',
        }),
      ]),
    );
  else {
    body.append(
      el('div', { className: 'box accent' }, [
        el('b', { text: 'Save this night to your Seduh ID' }),
        el('div', {
          className: 'muted',
          text: 'Private by default. One tap if you are signed in.',
        }),
      ]),
      on('Save to my Seduh ID', () => store.save(), 'primary'),
    );
  }
  return null;
}

const labelOf = (v) => SCALES.reaction.options.find((o) => o.value === v)?.label ?? v;

// "Origin: Guji, Ethiopia" lines. Blank details never reach here (infoLines drops them).
function infoList(lines) {
  return el(
    'ul',
    { className: 'info' },
    lines.map((l) =>
      el('li', {}, [
        el('span', { className: 'muted', text: `${l.label}: ` }),
        el('span', { text: l.value }),
      ]),
    ),
  );
}
