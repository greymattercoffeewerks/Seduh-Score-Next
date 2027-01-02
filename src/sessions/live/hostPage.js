// The host's page on the real database: the Sessions look around the host screens. An opening band (the round table,
// the brand, a title that says what this page is for), the account strip (who is signed in, Sign out, Back to Seduh)
// and the screen itself. The sign-in form is core's (loginScreen.js); hostPage.css only dresses it in the Sessions
// look, so a fix to the shared form reaches this page as well.
import { el } from '../../core/dom.js';
import { buildTable } from '../table.js';
import { mountHost, stopHost } from './liveHost.js';

export function buildHostChrome() {
  return {
    band: el('header', { className: 'host-band band' }),
    bar: el('div', { className: 'host-bar' }),
  };
}

export function mountHostPage({ band, bar, view, surface }, options = {}) {
  band.replaceChildren(
    buildTable(12, 0),
    el('div', { className: 'brandrow' }, [
      el('div', { className: 'brand', text: 'Seduh Sessions · Host' }),
      ...(surface ? [surface] : []),
    ]),
    el('h1', { text: 'Host a session' }),
    el('p', {
      className: 'host-lede',
      text: 'Start a tasting night, open the cups, and see the room react.',
    }),
    bar,
  );
  const ready = mountHost(view, { ...options, bar });
  return { ready, stop: stopHost };
}
