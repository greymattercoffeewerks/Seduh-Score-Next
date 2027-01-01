// Seduh Sessions, live: the real database behind the same guest phone and projector screens as the preview.
//   #/join/CODE    a guest's phone (no login)
//   #/screen/CODE  the projector (no login)
//   #/host         the host (organiser login)
import { el } from '../../core/dom.js';
import { getSupabase } from '../../core/supabaseClient.js';
import { buildSurfaceSwitch, initConsoleSurface } from '../../core/consoleSurface.js';
import { sessionsApi } from '../api.js';
import { renderGuest } from '../preview/guestScreen.js';
import { renderProjector } from '../preview/projectorScreen.js';
import { createLiveStore } from './liveStore.js';
import { buildHostChrome, mountHostPage } from './hostPage.js';

const app = document.getElementById('app');
const view = el('main', { className: 'view' });
const surface = buildSurfaceSwitch({
  target: document.documentElement,
  initial: initConsoleSurface(document),
});
const { band: hostBand, bar: hostBar } = buildHostChrome();
app.append(
  el('div', { className: 'tab-row' }, [
    el('span', { className: 'muted', text: 'Seduh Sessions' }),
    surface,
  ]),
  hostBand,
  hostBar,
  view,
);

let current = null;

function route() {
  current?.stop?.();
  current = null;
  hostBar.replaceChildren();
  hostBand.replaceChildren();
  app.classList.remove('host-page');
  const [, kind, rawCode] =
    (location.hash || '').match(/^#\/(join|screen|host)(?:\/([A-Za-z0-9]+))?/) ?? [];
  const code = rawCode?.toUpperCase();
  if (kind === 'host') {
    app.classList.add('host-page');
    mountHostPage({ band: hostBand, bar: hostBar, view });
    return;
  }
  if ((kind === 'join' || kind === 'screen') && code) {
    const store = createLiveStore({
      api: sessionsApi(getSupabase()),
      code,
      role: kind === 'join' ? 'guest' : 'projector',
      joinUrl: `${location.origin}${location.pathname}#/join/${code}`,
    });
    const ui = {};
    const draw = () =>
      kind === 'join' ? renderGuest(store, view, ui) : renderProjector(store, view, { full: true });
    store.subscribe(draw);
    store.start();
    draw();
    current = store;
    return;
  }
  const input = el('input', {
    attrs: {
      type: 'text',
      'aria-label': 'Session code',
      maxlength: '8',
      placeholder: 'Session code',
    },
  });
  view.replaceChildren(
    el('div', { className: 'phone-body' }, [
      el('h1', { text: 'Join a tasting' }),
      el('label', { className: 'field' }, [
        el('span', { className: 'muted', text: 'Session code' }),
        input,
      ]),
      Object.assign(
        el('button', { className: 'act primary', text: 'Join', attrs: { type: 'button' } }),
        {
          onclick: () => (location.hash = `#/join/${input.value.trim().toUpperCase()}`),
        },
      ),
      el('p', {}, [el('a', { text: 'I am hosting a session', attrs: { href: '#/host' } })]),
    ]),
  );
}
window.addEventListener('hashchange', route);
route();
