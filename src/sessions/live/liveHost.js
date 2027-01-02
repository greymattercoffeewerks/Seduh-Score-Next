// The host's page on the real database: sign in (the organiser login every console uses), start a session, run it,
// read the results. The doors check membership of the organisation, not this page; this page only asks.
import { el } from '../../core/dom.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { mountLoginScreen } from '../../core/loginScreen.js';
import { signOutWithTimeout } from '../../core/signOut.js';
import { buildQrBlock } from '../../core/qrBlock.js';
import { sessionsApi } from '../api.js';
import { normaliseResults } from '../rows.js';
import { DETAIL_FIELDS } from '../sampleInfo.js';
import { DEFAULT_DESCRIPTORS } from '../descriptors.js';
import { limitsFor } from '../limits.js';
import { cupList, cupRow, facts, setupFields, setupGrid, stepHead } from '../setupLayout.js';
import { isSummarisable } from '../summary.js';
import { showMySessions } from './mySessions.js';
import { showSummary } from './summaryPage.js';

// Where the host is, in the address (so a refresh or a shared link lands in the same place):
//   #/host                       My sessions
//   #/host/new                   start a session
//   #/host/session/<id>          one session: run it, or read its results again
//   #/host/session/<id>/summary  the one-page sheet and the downloads
export function parseHostRoute(hash) {
  const m = String(hash || '').match(
    /^#\/host(?:\/(?:(new)|session\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/summary)?))?\/?$/i,
  );
  if (!m) return { name: 'list' };
  if (m[1]) return { name: 'new' };
  if (m[2]) return { name: m[3] ? 'summary' : 'session', id: m[2].toLowerCase() };
  return { name: 'list' };
}

// the running session's poll, so leaving the page (or another route) can stop it
let stopLive = null;
// each mount takes a number; leaving the host page (or mounting again) bumps it, so a mount that was still waiting on
// the network finds it is out of date and draws nothing
let mountSeq = 0;
export function stopHost() {
  mountSeq += 1;
  stopLive?.();
  stopLive = null;
}
const POLL_MS = 2500;
const MESSAGES = {
  not_available:
    'The paid tier is not switched on for this organisation yet. Use Community for now.',
  not_in_tier: 'Community sessions use Like / Neutral / Not for me and no buying question.',
  bad_samples: 'Check the number of cups: Community takes up to 4, a paid session up to 12.',
  bad_tier: 'Pick a plan.',
  offline: 'Could not reach the server. Check the connection and try again.',
  wrong_phase: 'That step is not available right now.',
  not_found: 'That session was not found for your organisation.',
};
const say = (e) => MESSAGES[e] ?? 'Something went wrong. Try again.';

function btn(text, onClick, className = '') {
  const b = el('button', { className: `act ${className}`.trim(), text, attrs: { type: 'button' } });
  b.addEventListener('click', onClick);
  return b;
}
const field = (label, input) =>
  el('label', { className: 'field' }, [el('span', { className: 'muted', text: label }), input]);
const select = (label, options, value) => {
  const s = el(
    'select',
    { attrs: { 'aria-label': label } },
    options.map(([v, t]) => {
      const o = el('option', { text: t, attrs: { value: v } });
      if (v === value) o.selected = true;
      return o;
    }),
  );
  return [s, field(label, s)];
};

// The host's way out: who is signed in, Sign out (back to the login screen, so a wrong login can be swapped), and a
// link back to Seduh. It lives in its own strip above the screens, so no screen can lose it, and it is shown on
// every host screen including the "no organisation" dead end.
function renderAccountBar(bar, { client, email, onSignedOut }) {
  if (!bar) return;
  const msg = el('span', { className: 'error', attrs: { role: 'alert' } });
  const out = el('button', { className: 'act', attrs: { type: 'button' }, text: 'Sign out' });
  out.addEventListener('click', async () => {
    out.disabled = true;
    out.textContent = 'Signing out…';
    const failure = await signOutWithTimeout(client);
    if (failure) {
      msg.textContent = failure;
      out.disabled = false;
      out.textContent = 'Sign out';
      return;
    }
    bar.replaceChildren();
    onSignedOut();
  });
  bar.replaceChildren(
    el('span', { className: 'muted', text: email ? `Signed in as ${email}` : 'Signed in' }),
    out,
    el('a', { attrs: { href: '/app/' }, text: 'Back to Seduh' }),
    msg,
  );
}

export async function mountHost(
  root,
  { client = getSupabase(), storage = globalThis.sessionStorage, bar = null } = {},
) {
  stopHost();
  const seq = mountSeq;
  const stale = () => seq !== mountSeq;
  root.replaceChildren(el('p', { className: 'muted', text: 'Loading…' }));
  bar?.replaceChildren();
  const { data } = await client.auth.getSession();
  if (stale()) return;
  if (!data?.session) {
    // not signed in: the only way out is back to Seduh
    bar?.replaceChildren(el('a', { attrs: { href: '/app/' }, text: 'Back to Seduh' }));
    root.replaceChildren();
    await mountLoginScreen(root, {
      client,
      onSignedIn: () => mountHost(root, { client, storage, bar }),
    });
    return;
  }
  renderAccountBar(bar, {
    client,
    email: data.session.user?.email,
    onSignedOut: () => {
      stopHost();
      mountHost(root, { client, storage, bar });
    },
  });
  const orgs = await client.rpc('my_orgs');
  if (stale()) return;
  const org = Array.isArray(orgs.data) ? orgs.data[0] : null;
  if (!org) {
    root.replaceChildren(
      el('div', { className: 'block host-note' }, [
        el('h2', { text: 'This login cannot host a session' }),
        el('p', {
          text: 'This login does not belong to an organisation, so it cannot host a session. Sign out above and use your organiser login instead.',
        }),
      ]),
    );
    return;
  }
  const api = sessionsApi(client);
  const ctx = { client, storage, org };
  const route = parseHostRoute(location.hash);
  if (route.name === 'new') return showCreate(root, api, ctx);
  if (route.name === 'session') return showSession(root, api, route.id);
  if (route.name === 'summary') return showSummary(root, api, route.id, ctx);
  return showMySessions(root, api, ctx);
}

function showCreate(root, api, ctx) {
  const msg = el('p', { className: 'error', attrs: { role: 'alert' } });
  const name = el('input', {
    attrs: {
      type: 'text',
      'aria-label': 'Session name',
      maxlength: '60',
      placeholder: 'For example, Kopi Lorong blind cupping night',
    },
  });
  const [tier, tierField] = select(
    'Plan',
    [
      ['community', 'Community (free)'],
      ['session', 'Paid session'],
    ],
    'community',
  );
  const [scale, scaleField] = select(
    'Scoring',
    [
      ['reaction', 'Like / Neutral / Not for me'],
      ['ten', '1 to 10 (paid)'],
    ],
    'reaction',
  );
  const [buy, buyField] = select(
    'Buying question',
    [
      ['no', 'Off'],
      ['yes', 'On (paid)'],
    ],
    'no',
  );
  const [pace, paceField] = select(
    'Cup order',
    [
      ['guided', 'I open cups one by one'],
      ['open', 'All cups open at once'],
    ],
    'guided',
  );
  const [mode, modeField] = select(
    'Cup details',
    [
      ['blind', 'Blind: show at the reveal'],
      ['open', 'Open: show while tasting'],
    ],
    'blind',
  );
  const cupsBox = cupList([]);
  const cups = [];
  const limits = () => limitsFor(tier.value);
  const addCup = () => {
    const i = cups.length;
    const letter = String.fromCharCode(65 + i);
    const input = (label) =>
      el('input', {
        attrs: { type: 'text', 'aria-label': `Cup ${letter}: ${label}`, maxlength: '80' },
      });
    const row = {
      name: input('Name'),
      details: Object.fromEntries(DETAIL_FIELDS.map(({ key, label }) => [key, input(label)])),
    };
    cups.push(row);
    cupsBox.append(
      cupRow(
        letter,
        field('Name', row.name),
        DETAIL_FIELDS.map(({ key, label }) => field(label, row.details[key])),
      ),
    );
  };
  addCup();
  const more = btn(
    'Add a cup',
    () => {
      addCup();
      refresh();
    },
    'quiet',
  );
  const summary = el('div');
  const status = el('p', { className: 'muted' });
  const refresh = () => {
    const l = limits();
    more.disabled = cups.length >= l.samples;
    summary.replaceChildren(
      facts([
        ['Plan', tier.value === 'session' ? 'Paid session' : 'Community (free)'],
        ['Guests up to', String(l.guests)],
        ['Cups', `${cups.length} of ${l.samples}`],
        ['Scoring', scale.value === 'ten' ? '1 to 10' : 'Like / Neutral / Not for me'],
        ['Cup order', pace.value === 'open' ? 'All open at once' : 'You open them one by one'],
        ['Cup details', mode.value === 'open' ? 'Shown while tasting' : 'Hidden until the reveal'],
      ]),
    );
    status.textContent = name.value.trim()
      ? 'Next: create the session. You get the join code and the screen link.'
      : 'Next: give the session a name.';
  };
  for (const c of [name, tier, scale, buy, pace, mode]) {
    c.addEventListener('input', refresh);
    c.addEventListener('change', refresh);
  }
  const create = btn(
    'Create the session',
    async () => {
      msg.textContent = '';
      const samples = cups.map((c) => ({
        name: c.name.value,
        details: Object.fromEntries(DETAIL_FIELDS.map(({ key }) => [key, c.details[key].value])),
      }));
      const r = await api.create({
        orgId: ctx.org.org_id,
        name: name.value,
        tier: tier.value,
        scale: scale.value,
        askBuy: buy.value === 'yes',
        pace: pace.value,
        mode: mode.value,
        samples,
        descriptors: DEFAULT_DESCRIPTORS,
      });
      if (r.error) {
        msg.textContent = say(r.error);
        return;
      }
      // the address names the session, so a closed tab or a refresh comes back to it (and the list finds it too)
      location.hash = `#/host/session/${r.data.id}`;
    },
    'primary',
  );
  refresh();
  root.replaceChildren(
    el('main', { className: 'host live setup' }, [
      el('div', { className: 'page-head' }, [
        el('a', { className: 'act quiet', text: '← My sessions', attrs: { href: '#/host' } }),
        el('h1', { text: 'New tasting session' }),
        el('p', { className: 'muted', text: `Hosting for ${ctx.org.name}` }),
      ]),
      setupGrid(
        [
          el('section', {}, [
            stepHead(
              1,
              'Set up the night',
              'How guests score, and what they see while they taste.',
            ),
            setupFields([
              el('div', { className: 'wide' }, [field('Session name', name)]),
              tierField,
              scaleField,
              buyField,
              paceField,
              el('div', { className: 'wide' }, [modeField]),
            ]),
          ]),
          el('section', {}, [
            stepHead(
              2,
              'Your cups',
              'Every detail is optional. A blank one is never shown to guests.',
            ),
            cupsBox,
            more,
          ]),
        ],
        [
          el('section', {}, [stepHead(3, 'Start'), summary, status, msg]),
          el('div', { className: 'rail-actions' }, [create]),
        ],
      ),
    ]),
  );
}

function showSession(root, api, sessionId) {
  let timer = null;
  let gone = false;
  const base = `${location.origin}${location.pathname}`;
  const draw = (v) => {
    const guestUrl = `${base}#/join/${v.joinCode}`;
    const screenUrl = `${base}#/screen/${v.joinCode}`;
    const next = {
      lobby: ['start', 'Start the tasting'],
      tasting: null,
      revealed: ['end', 'End the session'],
    }[v.phase];
    const total = v.samples.length;
    const controls = [];
    if (next) controls.push(btn(next[1], () => step(next[0]), 'primary'));
    if (v.phase === 'tasting') {
      if (v.pace === 'guided' && v.current < total - 1)
        controls.push(btn('Open the next cup', () => step('open_next'), 'primary'));
      if (v.current >= total - 1) controls.push(btn('Reveal', () => step('reveal'), 'primary'));
    }
    const rows = normaliseResults(v.results, { scale: v.scale, askBuy: v.askBuy });
    const shared = v.guests.filter((g) => g.shareContact);
    root.replaceChildren(
      el('main', { className: 'host live' }, [
        el('p', {}, [
          el('a', { className: 'act quiet', text: '← My sessions', attrs: { href: '#/host' } }),
        ]),
        el('h1', { text: v.name }),
        ...(v.isTest
          ? [
              el('p', {
                className: 'test-note',
                text: 'Test session: not a real tasting',
                attrs: { role: 'note' },
              }),
            ]
          : []),
        el('p', {
          className: 'muted',
          text: `${v.phase} · ${v.guests.length} of ${v.maxGuests} guests${v.phase === 'ended' ? '' : ` · code ${v.joinCode}`}`,
        }),
        ...(v.phase === 'ended'
          ? []
          : [
              buildQrBlock({
                url: guestUrl,
                caption: 'Guests scan to join',
                label: guestUrl.replace(/^https?:\/\//, ''),
              }),
              el('p', {}, [
                el('a', {
                  text: 'Open the projector screen',
                  attrs: { href: screenUrl, target: '_blank', rel: 'noopener' },
                }),
              ]),
            ]),
        el('div', { className: 'controls' }, controls),
        el('p', { className: 'error', attrs: { role: 'alert', id: 'live-msg' } }),
        el('h3', { text: 'Results' }),
        v.results.some((r) => r.n > 0) || v.phase === 'revealed' || v.phase === 'ended'
          ? el(
              'ul',
              { className: 'rules' },
              rows.map((r) =>
                el('li', {
                  text: `${r.answered ? `${r.place}. ` : ''}Cup ${r.id}${r.revealName ? ` · ${r.revealName}` : ''}: ${
                    !r.answered
                      ? 'no answers yet'
                      : v.scale === 'reaction'
                        ? `${r.percentLiked}% liked`
                        : `average ${r.average}`
                  } (${r.n} ${r.n === 1 ? 'answer' : 'answers'})${r.buy && r.buyN > 0 ? ` · ${r.buy.yes} of ${r.buyN} would buy` : ''}`,
                }),
              ),
            )
          : el('p', { className: 'muted', text: 'Results appear here as guests answer.' }),
        el('h3', { text: 'Guests who shared their email' }),
        shared.length === 0
          ? el('p', { className: 'muted', text: 'Nobody yet.' })
          : el(
              'ul',
              { className: 'rules' },
              shared.map((g) => el('li', { text: `${g.nickname}: ${g.contact}` })),
            ),
        ...(isSummarisable(v)
          ? [
              el('p', {}, [
                el('a', {
                  className: 'act primary',
                  text: 'Summary and downloads',
                  attrs: { href: `#/host/session/${v.id}/summary` },
                }),
              ]),
            ]
          : []),
        el('p', { className: 'page-links' }, [
          el('a', { className: 'act quiet', text: 'My sessions', attrs: { href: '#/host' } }),
          el('a', {
            className: 'act quiet',
            text: 'Start a new session',
            attrs: { href: '#/host/new' },
          }),
        ]),
      ]),
    );
  };
  const stop = () => {
    gone = true;
    if (timer) clearTimeout(timer);
  };
  stopLive = stop;
  async function step(action) {
    const r = await api.setPhase(sessionId, action);
    if (r.error) {
      const m = document.getElementById('live-msg');
      if (m) m.textContent = say(r.error);
      return;
    }
    await tick(false);
  }
  let lastSnap = '';
  async function tick(loop = true) {
    if (gone) return;
    const r = await api.hostView(sessionId);
    if (gone) return; // the host left this page while the answer was on its way
    const note = document.getElementById('live-msg');
    if (r.error === 'not_found') {
      // Only the database saying "no such session for you" forgets it. A dropped connection must never lose a
      // running session: keep it, say so, and try again.
      root.replaceChildren(
        el('main', { className: 'host live' }, [
          el('p', { text: say(r.error) }),
          el('a', { className: 'act primary', text: 'My sessions', attrs: { href: '#/host' } }),
        ]),
      );
      return;
    }
    if (r.error) {
      if (note) note.textContent = 'Connection problem. Trying again…';
      if (loop) timer = setTimeout(tick, POLL_MS);
      return;
    }
    // only the "connection problem" note goes away on a good answer; a message from a button the host pressed stays
    if (note && note.textContent.startsWith('Connection problem')) note.textContent = '';
    const snap = JSON.stringify(r.data);
    if (snap !== lastSnap) {
      lastSnap = snap;
      // a redraw must not move the page or drop the message of the last button press
      const y = window.scrollY;
      const kept = document.getElementById('live-msg')?.textContent ?? '';
      draw(r.data);
      const fresh = document.getElementById('live-msg');
      if (fresh && kept) fresh.textContent = kept;
      if (y > 0) window.scrollTo(0, y);
    }
    // an ended session cannot change any more: no need to keep asking, and it stays readable
    if (loop && r.data.phase !== 'ended') timer = setTimeout(tick, POLL_MS);
  }
  tick();
}
