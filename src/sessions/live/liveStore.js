// The guest and projector screens' store when the data is the real database. It has the same read side as the preview
// store (chrome / guestView / projectorView / subscribe) so the SAME screens draw both. It polls the two guest doors
// every couple of seconds (no login, no realtime channel yet) and only redraws when something actually changed, so a
// guest typing is not interrupted by a poll that found nothing new.
import { normaliseResults } from '../rows.js';

const keyFor = (code) => `seduh.sessions.guest.${code}`;

export function createLiveStore({
  api,
  code,
  role,
  // localStorage, not sessionStorage: closing the tab and scanning the code again must be the SAME guest, not a second seat
  storage = globalThis.localStorage,
  joinUrl = null,
  pollMs = 2500,
  // wrapped: a browser's setTimeout throws 'Illegal invocation' when called as a method of another object
  timers = { set: (f, ms) => setTimeout(f, ms), clear: (t) => clearTimeout(t) },
}) {
  let token = role === 'guest' ? (storage?.getItem(keyFor(code)) ?? null) : null;
  let pview = null;
  let gview = null;
  let problem = null;
  let last = '';
  let timer = null;
  let stopped = true;
  const listeners = new Set();
  const emit = () => listeners.forEach((f) => f());

  async function refresh() {
    const p = await api.projectorView(code);
    // Only "no such session" is a verdict. A dropped connection keeps what was on screen and tries again next poll.
    if (p.error === 'not_found') problem = 'not_found';
    else if (!p.error) {
      problem = null;
      pview = p.data;
    }
    if (token) {
      const g = await api.guestView(code, token);
      if (g.error === 'not_found') {
        token = null;
        gview = null;
        storage?.removeItem(keyFor(code));
      } else if (!g.error) gview = g.data;
    }
    const snapshot = JSON.stringify([pview, gview, problem, Boolean(token)]);
    if (snapshot !== last) {
      last = snapshot;
      emit();
    }
  }

  function loop() {
    if (stopped) return;
    timer = timers.set(async () => {
      await refresh();
      loop();
    }, pollMs);
  }

  const scaleOf = () => gview?.scale ?? pview?.scale ?? 'reaction';
  const askBuyOf = () => Boolean(gview?.askBuy ?? pview?.askBuy);

  return {
    start() {
      stopped = false;
      refresh().then(loop);
    },
    stop() {
      stopped = true;
      if (timer) timers.clear(timer);
    },
    problem: () => problem,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    chrome: () => ({
      name: pview?.name ?? (problem ? 'Session not found' : 'Loading…'),
      ownLook: false,
      guestLimit: pview?.guestLimit ?? 20,
      joined: pview?.guestCount ?? 0,
      scale: scaleOf(),
      subtitle: 'Tasting session',
      lobbyHint: '',
      footer: '',
      canSave: false,
      contactDefault: '',
      nickDefault: '',
      problem,
      joinUrl,
    }),
    guestView() {
      if (!token || !gview) return null;
      const view = { ...gview };
      if (gview.results)
        view.results = normaliseResults(gview.results, {
          scale: gview.scale,
          askBuy: gview.askBuy,
        });
      else delete view.results;
      return view;
    },
    projectorView() {
      const v = {
        ...(pview ?? {
          phase: 'lobby',
          samples: [],
          locked: {},
          info: {},
          nicknames: [],
          guestCount: 0,
          guestLimit: 20,
          name: '',
          current: -1,
          pace: 'guided',
        }),
      };
      if (v.results)
        v.results = normaliseResults(v.results, { scale: scaleOf(), askBuy: askBuyOf() });
      return v;
    },
    saved: () => false,
    save() {},
    async join(nickname, share, contact) {
      const r = await api.join(code, nickname, share, contact);
      if (r.error) return r.error;
      token = r.data.token;
      storage?.setItem(keyFor(code), token);
      await refresh();
      return null;
    },
    async answer(label, { score, tags, buy }) {
      const r = await api.answer(code, token, label, score, tags, buy);
      if (!r.error) await refresh();
      return r.error;
    },
  };
}
