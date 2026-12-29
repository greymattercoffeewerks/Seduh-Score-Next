// Seduh Sessions preview: guest phone, projector and host dashboard over one in-memory sample session.
import { el } from '../../core/dom.js';
import { createStore } from './store.js';
import { renderGuest } from './guestScreen.js';
import { renderProjector } from './projectorScreen.js';
import { renderHost } from './hostScreen.js';
import { SAMPLE_BANNER } from './sample.js';

const VIEWS = [
  ['guest', 'Guest phone'],
  ['projector', 'Projector'],
  ['host', 'Host'],
];

const store = createStore();
const ui = {};
let active = (location.hash || '#guest').slice(1);
if (!VIEWS.some(([id]) => id === active)) active = 'guest';

const app = document.getElementById('app');
const banner = el('div', {
  className: 'sample-banner',
  text: SAMPLE_BANNER,
  attrs: { role: 'note' },
});
const tabs = el('div', { className: 'tabs', attrs: { role: 'tablist' } });
const stage = el('main', { className: 'view' });
app.append(banner, tabs, stage);

function draw() {
  document.body.dataset.look = store.get().limits.ownLook ? 'host' : 'plain';
  tabs.replaceChildren(
    ...VIEWS.map(([id, label]) => {
      const b = el('button', {
        className: `tab ${id === active ? 'on' : ''}`.trim(),
        text: label,
        attrs: { type: 'button', role: 'tab', 'aria-selected': String(id === active) },
      });
      b.addEventListener('click', () => {
        active = id;
        history.replaceState(null, '', `#${id}`);
        draw();
      });
      return b;
    }),
  );
  if (active === 'guest') renderGuest(store, stage, ui);
  else if (active === 'projector') renderProjector(store, stage);
  else renderHost(store, stage);
}

store.subscribe(draw);
draw();
