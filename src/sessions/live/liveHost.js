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

const LAST = 'seduh.sessions.host.last';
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
  root.replaceChildren(el('p', { className: 'muted', text: 'Loading…' }));
  bar?.replaceChildren();
  const { data } = await client.auth.getSession();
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
  // a session the tab kept for another login must not be offered to this one
  renderAccountBar(bar, {
    client,
    email: data.session.user?.email,
    onSignedOut: () => {
      storage?.removeItem(LAST);
      mountHost(root, { client, storage, bar });
    },
  });
  const orgs = await client.rpc('my_orgs');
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
  const last = storage?.getItem(LAST);
  if (last) return showSession(root, api, last, { client, storage, org });
  return showCreate(root, api, { client, storage, org });
}

function showCreate(root, api, ctx) {
  const msg = el('p', { className: 'error', attrs: { role: 'alert' } });
  const name = el('input', {
    attrs: {
      type: 'text',
      'aria-label': 'Session name',
      maxlength: '60',
      placeholder: 'Session name',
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
  const cupsBox = el('div', { className: 'cups-form' });
  const cups = [];
  const addCup = () => {
    const i = cups.length;
    const row = {
      name: el('input', {
        attrs: {
          type: 'text',
          'aria-label': `Cup ${String.fromCharCode(65 + i)}: Name`,
          maxlength: '80',
        },
      }),
      details: Object.fromEntries(
        DETAIL_FIELDS.map(({ key, label }) => [
          key,
          el('input', {
            attrs: {
              type: 'text',
              'aria-label': `Cup ${String.fromCharCode(65 + i)}: ${label}`,
              maxlength: '80',
            },
          }),
        ]),
      ),
    };
    cups.push(row);
    cupsBox.append(
      el('fieldset', { className: 'cup-fields' }, [
        el('legend', { text: `Cup ${String.fromCharCode(65 + i)}` }),
        field('Name (optional)', row.name),
        ...DETAIL_FIELDS.map(({ key, label }) => field(`${label} (optional)`, row.details[key])),
      ]),
    );
  };
  addCup();
  const more = btn('Add a cup', () => addCup(), 'quiet');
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
      ctx.storage?.setItem(LAST, r.data.id);
      showSession(root, api, r.data.id, ctx);
    },
    'primary',
  );
  root.replaceChildren(
    el('main', { className: 'host live' }, [
      el('h1', { text: 'New tasting session' }),
      el('p', { className: 'muted', text: `Hosting for ${ctx.org.name}` }),
      field('Session name', name),
      tierField,
      scaleField,
      buyField,
      paceField,
      modeField,
      el('h3', { text: 'Your cups' }),
      cupsBox,
      more,
      msg,
      create,
    ]),
  );
}

function showSession(root, api, sessionId, ctx) {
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
        el('h1', { text: v.name }),
        el('p', {
          className: 'muted',
          text: `${v.phase} · ${v.guests.length} of ${v.maxGuests} guests · code ${v.joinCode}`,
        }),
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
        btn(
          'Start a different session',
          () => {
            ctx.storage?.removeItem(LAST);
            stop();
            showCreate(root, api, ctx);
          },
          'quiet',
        ),
      ]),
    );
  };
  const stop = () => {
    gone = true;
    if (timer) clearTimeout(timer);
  };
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
    const note = document.getElementById('live-msg');
    if (r.error === 'not_found') {
      // Only the database saying "no such session for you" forgets it. A dropped connection must never lose a
      // running session: keep it, say so, and try again.
      ctx.storage?.removeItem(LAST);
      root.replaceChildren(
        el('p', { text: say(r.error) }),
        btn('Start a new session', () => showCreate(root, api, ctx), 'primary'),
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
    if (loop) timer = setTimeout(tick, POLL_MS);
  }
  tick();
}
