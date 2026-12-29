// Seduh Sessions preview: guest phone, projector and host dashboard over one in-memory sample session.
import { el } from '../../core/dom.js';
import { createStore } from './store.js';
import { renderGuest } from './guestScreen.js';
import { renderProjector } from './projectorScreen.js';
import { renderHost } from './hostScreen.js';
import { buildTablist } from '../../core/tablist.js';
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
const stage = el('main', { className: 'view' });
const { list: tabs } = buildTablist({
  idBase: 'sessions-preview',
  label: 'Preview screens',
  tabs: VIEWS.map(([id, label]) => ({ id, label })),
  selected: active,
  panel: stage,
  onSelect(id) {
    active = id;
    history.replaceState(null, '', `#${id}`);
    draw();
  },
});
app.append(banner, tabs, stage);

// A paid session shows the host's own look. These are sample values for a made-up roaster; a real session
// would read them from the host's saved look, so they live here and not in the stylesheet.
const HOST_LOOK = {
  '--bg': '#2a1a14',
  '--panel': '#3a251c',
  '--raised': '#4a3125',
  '--ink': '#f6ead8',
  '--muted': '#d9c5ae',
  '--accent': '#e8893f',
  '--on-accent': '#2a1a14',
  '--line': '#5a3d2e',
  '--banner': 'linear-gradient(135deg, #7a3a1c, #c9692b)',
  '--logo-ink': '#7a3a1c',
};

function draw() {
  const own = store.get().limits.ownLook;
  document.body.dataset.look = own ? 'host' : 'plain';
  for (const [k, v] of Object.entries(HOST_LOOK))
    if (own) document.body.style.setProperty(k, v);
    else document.body.style.removeProperty(k);
  if (active === 'guest') renderGuest(store, stage, ui);
  else if (active === 'projector') renderProjector(store, stage);
  else renderHost(store, stage);
}

store.subscribe(draw);
draw();
